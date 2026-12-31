/**
 * Single Location Tracking Service
 * ---------------------------------------------------------------------------
 * Isolated into one module so a Capacitor background location plugin
 * (e.g. @capacitor-community/background-geolocation) can replace the browser
 * Geolocation API implementation without changing UI components.
 *
 * Sync cadence enforced by the spec:
 *   - While ONLINE and on an active trip: every 7 seconds (5–10s window)
 *   - While ONLINE and idle:              every 45 seconds (30–60s window)
 *   - While OFFLINE:                      completely stopped
 */

import { getSupabaseClient } from '@/src/lib/supabase';
import type { Coordinates } from '@/src/types/database';

export type TrackingMode = 'idle' | 'trip';

export interface TrackingSnapshot {
  lat: number;
  lng: number;
  heading: number | null;
  speedMps: number | null;
  timestamp: number;
}

export interface TrackingCallbacks {
  onPosition?: (pos: TrackingSnapshot) => void;
  onError?: (message: string) => void;
}

const IDLE_INTERVAL_MS = 45_000;
const TRIP_INTERVAL_MS = 7_000;

class LocationTrackingService {
  private active = false;
  private mode: TrackingMode = 'idle';
  private intervalId: number | null = null;
  private watchId: number | null = null;
  private lastSentAt = 0;
  private latestPosition: TrackingSnapshot | null = null;
  private callbacks: TrackingCallbacks = {};

  public async requestOneShotPosition(): Promise<Coordinates> {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      throw new Error('Geolocation is not supported by this browser.');
    }

    return new Promise((resolve, reject) => {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        },
        (err) => {
          reject(new Error(err.message || 'Location permission denied.'));
        },
        { enableHighAccuracy: true, timeout: 12_000, maximumAge: 5_000 }
      );
    });
  }

  public async start(mode: TrackingMode, callbacks: TrackingCallbacks = {}): Promise<void> {
    this.mode = mode;
    this.callbacks = callbacks;

    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      callbacks.onError?.('Geolocation is not supported on this device.');
      return;
    }

    this.stopTimersOnly();
    this.active = true;

    // Immediate fix so rider appears online right away
    try {
      const first = await this.captureFix();
      if (first && this.active) {
        await this.pushToServer(first, true);
      }
    } catch (err) {
      this.callbacks.onError?.(err instanceof Error ? err.message : 'Unable to read GPS.');
    }

    // Watch position smoothly for local map rendering; throttle server RPC uploads
    this.watchId = navigator.geolocation.watchPosition(
      (pos) => {
        const snapshot: TrackingSnapshot = {
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          heading: pos.coords.heading ?? null,
          speedMps: pos.coords.speed ?? null,
          timestamp: Date.now(),
        };
        this.latestPosition = snapshot;
        this.callbacks.onPosition?.(snapshot);

        const cadence = this.mode === 'trip' ? TRIP_INTERVAL_MS : IDLE_INTERVAL_MS;
        if (this.active && Date.now() - this.lastSentAt >= cadence) {
          void this.pushToServer(snapshot, true);
        }
      },
      (err) => {
        this.callbacks.onError?.(err.message || 'GPS signal lost.');
      },
      { enableHighAccuracy: true, maximumAge: 3_000, timeout: 15_000 }
    );

    // Heartbeat timer ensures regular updates even when stationary
    this.scheduleHeartbeat();
  }

  public setMode(mode: TrackingMode): void {
    if (this.mode === mode) return;
    this.mode = mode;
    if (this.active) {
      this.scheduleHeartbeat();
      if (this.latestPosition) {
        void this.pushToServer(this.latestPosition, true);
      }
    }
  }

  public async stop(markOfflineOnServer = false): Promise<void> {
    this.active = false;
    this.stopTimersOnly();

    if (markOfflineOnServer) {
      const client = getSupabaseClient();
      if (client) {
        await client.rpc('update_location', {
          p_lat: this.latestPosition?.lat ?? null,
          p_lng: this.latestPosition?.lng ?? null,
          p_online: false,
          p_heading: null,
          p_speed_mps: null,
        });
      }
    }
  }

  public getLatestPosition(): TrackingSnapshot | null {
    return this.latestPosition;
  }

  public isRunning(): boolean {
    return this.active;
  }

  private scheduleHeartbeat(): void {
    if (this.intervalId !== null) {
      window.clearInterval(this.intervalId);
      this.intervalId = null;
    }
    const cadence = this.mode === 'trip' ? TRIP_INTERVAL_MS : IDLE_INTERVAL_MS;
    this.intervalId = window.setInterval(async () => {
      if (!this.active) return;
      try {
        const snap = this.latestPosition && Date.now() - this.latestPosition.timestamp < cadence
          ? this.latestPosition
          : await this.captureFix();
        if (snap && this.active) {
          await this.pushToServer(snap, true);
        }
      } catch {
        // Transient GPS timeouts are retried on the next heartbeat
      }
    }, cadence);
  }

  private stopTimersOnly(): void {
    if (this.intervalId !== null) {
      window.clearInterval(this.intervalId);
      this.intervalId = null;
    }
    if (this.watchId !== null && typeof navigator !== 'undefined' && navigator.geolocation) {
      navigator.geolocation.clearWatch(this.watchId);
      this.watchId = null;
    }
  }

  private captureFix(): Promise<TrackingSnapshot | null> {
    return new Promise((resolve, reject) => {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const snapshot: TrackingSnapshot = {
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
            heading: pos.coords.heading ?? null,
            speedMps: pos.coords.speed ?? null,
            timestamp: Date.now(),
          };
          this.latestPosition = snapshot;
          this.callbacks.onPosition?.(snapshot);
          resolve(snapshot);
        },
        (err) => reject(new Error(err.message || 'Location permission denied.')),
        { enableHighAccuracy: true, timeout: 12_000, maximumAge: 5_000 }
      );
    });
  }

  private async pushToServer(snap: TrackingSnapshot, online: boolean): Promise<void> {
    const client = getSupabaseClient();
    if (!client) return;
    this.lastSentAt = Date.now();
    const { error } = await client.rpc('update_location', {
      p_lat: snap.lat,
      p_lng: snap.lng,
      p_online: online,
      p_heading: snap.heading,
      p_speed_mps: snap.speedMps,
    });
    if (error) {
      this.callbacks.onError?.(error.message);
    }
  }
}

export const locationTracker = new LocationTrackingService();
