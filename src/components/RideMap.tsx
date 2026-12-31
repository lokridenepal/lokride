import React, { useEffect, useRef } from 'react';
import * as maplibregl from 'maplibre-gl';
import type { GeoJSONSource, LngLatBoundsLike, Map as MapLibreMap, Marker } from 'maplibre-gl';
import type { Coordinates } from '@/src/types/database';

// Point MapLibre to the self-contained ES module worker served from /public
// so Vite's .vite/deps pre-bundler cannot break relative worker resolution.
if (typeof window !== 'undefined' && typeof maplibregl.setWorkerUrl === 'function') {
  maplibregl.setWorkerUrl(`${window.location.origin}/maplibre-gl-worker.mjs`);
}

const TILE_URL =
  (import.meta.env.VITE_OSM_TILE_URL as string | undefined)?.trim() ||
  'https://tile.openstreetmap.org/{z}/{x}/{y}.png';

export const DEFAULT_MAP_CENTER: Coordinates = { lat: 27.7172, lng: 85.324 }; // Kathmandu default until GPS locks

interface RideMapProps {
  center?: Coordinates;
  zoom?: number;
  pickup?: Coordinates | null;
  dropoff?: Coordinates | null;
  riderLocation?: Coordinates | null;
  riderHeading?: number | null;
  crosshairMode?: 'none' | 'pickup' | 'dropoff';
  onCenterMoveEnd?: (coords: Coordinates) => void;
  fitRouteKey?: string;
  interactive?: boolean;
  className?: string;
}

function createPinElement(variant: 'pickup' | 'dropoff' | 'rider'): HTMLDivElement {
  const el = document.createElement('div');
  if (variant === 'pickup') {
    el.className = 'w-5 h-5 rounded-full bg-emerald-700 border-[3px] border-white shadow-md';
    el.setAttribute('aria-label', 'Pickup pin');
  } else if (variant === 'dropoff') {
    el.className = 'w-5 h-5 rounded-sm bg-slate-900 border-[3px] border-white shadow-md';
    el.setAttribute('aria-label', 'Drop-off pin');
  } else {
    el.className =
      'w-9 h-9 rounded-full bg-emerald-700 border-[3px] border-white shadow-lg flex items-center justify-center text-white';
    el.setAttribute('aria-label', 'Rider live location');
    const arrow = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    arrow.setAttribute('viewBox', '0 0 24 24');
    arrow.setAttribute('width', '18');
    arrow.setAttribute('height', '18');
    arrow.setAttribute('fill', 'currentColor');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', 'M12 2L4.5 20.29l.71.71L12 18l6.79 3 .71-.71z');
    arrow.appendChild(path);
    el.appendChild(arrow);
  }
  return el;
}

export const RideMap: React.FC<RideMapProps> = ({
  center = DEFAULT_MAP_CENTER,
  zoom = 14,
  pickup = null,
  dropoff = null,
  riderLocation = null,
  riderHeading = null,
  crosshairMode = 'none',
  onCenterMoveEnd,
  fitRouteKey,
  interactive = true,
  className = 'w-full h-full',
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const pickupMarkerRef = useRef<Marker | null>(null);
  const dropoffMarkerRef = useRef<Marker | null>(null);
  const riderMarkerRef = useRef<Marker | null>(null);
  const moveCallbackRef = useRef(onCenterMoveEnd);
  const readyRef = useRef(false);

  moveCallbackRef.current = onCenterMoveEnd;

  useEffect(() => {
    const container = containerRef.current;
    if (!container || mapRef.current) return;

    const map = new maplibregl.Map({
      container,
      style: {
        version: 8,
        sources: {
          osm: {
            type: 'raster',
            tiles: [TILE_URL],
            tileSize: 256,
            attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors',
          },
        },
        layers: [
          {
            id: 'osm-tiles',
            type: 'raster',
            source: 'osm',
            minzoom: 0,
            maxzoom: 19,
          },
        ],
      },
      center: [center.lng, center.lat],
      zoom,
      interactive,
      attributionControl: false,
    });

    map.addControl(new maplibregl.AttributionControl({ compact: false }), 'bottom-left');
    if (interactive) {
      map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
    }

    map.on('load', () => {
      readyRef.current = true;
      map.addSource('route-line', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });
      map.addLayer({
        id: 'route-line-layer',
        type: 'line',
        source: 'route-line',
        paint: {
          'line-color': '#047857',
          'line-width': 4,
          'line-dasharray': [2, 1.5],
          'line-opacity': 0.9,
        },
        layout: {
          'line-cap': 'round',
          'line-join': 'round',
        },
      });
    });

    map.on('moveend', () => {
      if (!moveCallbackRef.current) return;
      const c = map.getCenter();
      moveCallbackRef.current({ lat: c.lat, lng: c.lng });
    });

    mapRef.current = map;

    const ro = new ResizeObserver(() => {
      map.resize();
    });
    ro.observe(container);

    return () => {
      ro.disconnect();
      pickupMarkerRef.current?.remove();
      dropoffMarkerRef.current?.remove();
      riderMarkerRef.current?.remove();
      map.remove();
      mapRef.current = null;
      readyRef.current = false;
    };
  }, []);

  // Recenter smoothly when external center changes explicitly (outside crosshair pan)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || crosshairMode !== 'none') return;
    if (pickup && dropoff) return;
    map.easeTo({ center: [center.lng, center.lat], zoom, duration: 500 });
  }, [center.lat, center.lng, crosshairMode, zoom, pickup, dropoff]);

  // Sync pickup marker
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (pickup) {
      if (!pickupMarkerRef.current) {
        pickupMarkerRef.current = new maplibregl.Marker({ element: createPinElement('pickup') })
          .setLngLat([pickup.lng, pickup.lat])
          .addTo(map);
      } else {
        pickupMarkerRef.current.setLngLat([pickup.lng, pickup.lat]);
      }
    } else if (pickupMarkerRef.current) {
      pickupMarkerRef.current.remove();
      pickupMarkerRef.current = null;
    }
  }, [pickup]);

  // Sync dropoff marker
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (dropoff) {
      if (!dropoffMarkerRef.current) {
        dropoffMarkerRef.current = new maplibregl.Marker({ element: createPinElement('dropoff') })
          .setLngLat([dropoff.lng, dropoff.lat])
          .addTo(map);
      } else {
        dropoffMarkerRef.current.setLngLat([dropoff.lng, dropoff.lat]);
      }
    } else if (dropoffMarkerRef.current) {
      dropoffMarkerRef.current.remove();
      dropoffMarkerRef.current = null;
    }
  }, [dropoff]);

  // Sync live rider marker
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (riderLocation) {
      if (!riderMarkerRef.current) {
        riderMarkerRef.current = new maplibregl.Marker({ element: createPinElement('rider') })
          .setLngLat([riderLocation.lng, riderLocation.lat])
          .addTo(map);
      } else {
        riderMarkerRef.current.setLngLat([riderLocation.lng, riderLocation.lat]);
      }
      if (typeof riderHeading === 'number' && Number.isFinite(riderHeading)) {
        riderMarkerRef.current?.setRotation(riderHeading);
      }
    } else if (riderMarkerRef.current) {
      riderMarkerRef.current.remove();
      riderMarkerRef.current = null;
    }
  }, [riderLocation, riderHeading]);

  // Sync dashed connector route line
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const updateLine = () => {
      const source = map.getSource('route-line') as GeoJSONSource | undefined;
      if (!source) return;
      const features: Array<{
        type: 'Feature';
        properties: Record<string, never>;
        geometry: { type: 'LineString'; coordinates: [number, number][] };
      }> = [];
      if (pickup && dropoff) {
        features.push({
          type: 'Feature',
          properties: {},
          geometry: {
            type: 'LineString',
            coordinates: [
              [pickup.lng, pickup.lat],
              [dropoff.lng, dropoff.lat],
            ],
          },
        });
      }
      source.setData({ type: 'FeatureCollection', features });
    };

    if (readyRef.current) {
      updateLine();
    } else {
      map.once('load', updateLine);
    }
  }, [pickup, dropoff]);

  // Fit bounds whenever requested route key changes
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !fitRouteKey) return;
    const pts: Coordinates[] = [];
    if (pickup) pts.push(pickup);
    if (dropoff) pts.push(dropoff);
    if (riderLocation) pts.push(riderLocation);
    if (pts.length === 0) return;

    if (pts.length === 1) {
      map.easeTo({ center: [pts[0].lng, pts[0].lat], zoom: 15, duration: 500 });
      return;
    }

    const bounds = new maplibregl.LngLatBounds(
      [pts[0].lng, pts[0].lat],
      [pts[0].lng, pts[0].lat]
    );
    pts.slice(1).forEach((p) => bounds.extend([p.lng, p.lat]));
    map.fitBounds(bounds as LngLatBoundsLike, { padding: 72, maxZoom: 16, duration: 500 });
  }, [fitRouteKey]);

  return (
    <div className={`relative overflow-hidden bg-slate-200 ${className}`}>
      <div ref={containerRef} className="w-full h-full" />

      {crosshairMode !== 'none' && (
        <div
          className="pointer-events-none absolute inset-0 flex items-center justify-center z-10"
          aria-hidden="true"
        >
          <div className="flex flex-col items-center -translate-y-4">
            <div
              className={`w-6 h-6 rounded-full border-[3px] border-white shadow-lg ${
                crosshairMode === 'pickup' ? 'bg-emerald-700' : 'bg-slate-900'
              }`}
            />
            <div className="w-0.5 h-4 bg-slate-900/70" />
            <div className="w-2.5 h-1 rounded-full bg-slate-900/30" />
          </div>
        </div>
      )}
    </div>
  );
};
