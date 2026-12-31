export type UserRole = 'passenger' | 'rider' | 'admin';
export type VehicleType = 'bike' | 'car';
export type ApplicationStatus = 'pending' | 'approved' | 'rejected';
export type TripStatus =
  | 'requested'
  | 'accepted'
  | 'arrived'
  | 'started'
  | 'completed'
  | 'cancelled'
  | 'expired';
export type PaymentMethod = 'cash' | 'digital';
export type PaymentStatus = 'pending' | 'processing' | 'paid' | 'failed' | 'refunded';

export interface Profile {
  id: string;
  email: string;
  full_name: string;
  phone: string;
  role: UserRole;
  blocked: boolean;
  created_at: string;
  updated_at: string;
}

export interface Vehicle {
  id: string;
  rider_id: string;
  vehicle_type: VehicleType;
  plate_number: string;
  make_model: string;
  color: string;
  created_at: string;
  updated_at: string;
}

export interface RiderApplication {
  id: string;
  rider_id: string;
  license_doc_path: string | null;
  registration_doc_path: string | null;
  id_doc_path: string | null;
  status: ApplicationStatus;
  reviewer_notes: string;
  reviewed_by: string | null;
  reviewed_at: string | null;
  submitted_at: string;
  updated_at: string;
}

export interface RiderStatusRow {
  rider_id: string;
  is_online: boolean;
  heading: number | null;
  speed_mps: number | null;
  updated_at: string;
}

export interface RiderLiveLocation {
  lat: number;
  lng: number;
  heading: number | null;
  speed_mps: number | null;
  is_online: boolean;
  updated_at: string;
}

export interface FareSettings {
  vehicle_type: VehicleType;
  base_fare: number;
  per_km_rate: number;
  minimum_fare: number;
  road_factor: number;
  search_radius_km: number;
  currency: string;
  updated_by: string | null;
  updated_at: string;
}

export interface AppSettings {
  id: number;
  service_area_enabled: boolean;
  service_area_name: string;
  service_area_lat: number;
  service_area_lng: number;
  service_area_radius_km: number;
  cash_only: boolean;
  support_phone: string;
  support_whatsapp: string;
  notice_text: string;
  updated_by: string | null;
  updated_at: string;
}

export interface FareEstimate {
  vehicle_type: VehicleType;
  distance_km: number;
  straight_km: number;
  road_factor: number;
  base_fare: number;
  per_km_rate: number;
  minimum_fare: number;
  fare_amount: number;
  currency: string;
  estimated_minutes: number;
}

export interface Trip {
  id: string;
  passenger_id: string;
  rider_id: string | null;
  vehicle_type: VehicleType;
  status: TripStatus;
  pickup_lat: number;
  pickup_lng: number;
  pickup_address: string;
  dropoff_lat: number;
  dropoff_lng: number;
  dropoff_address: string;
  distance_km: number;
  fare_amount: number;
  currency: string;
  payment_method: PaymentMethod;
  payment_status: PaymentStatus;
  payment_reference: string | null;
  paid_at: string | null;
  cancel_reason: string | null;
  cancelled_by: string | null;
  expires_at: string;
  requested_at: string;
  accepted_at: string | null;
  arrived_at: string | null;
  started_at: string | null;
  completed_at: string | null;
  cancelled_at: string | null;
  updated_at: string;
}

export interface NearbyTripRequest {
  id: string;
  passenger_id: string;
  passenger_name: string;
  vehicle_type: VehicleType;
  pickup_lat: number;
  pickup_lng: number;
  pickup_address: string;
  dropoff_lat: number;
  dropoff_lng: number;
  dropoff_address: string;
  distance_km: number;
  pickup_distance_km: number | null;
  fare_amount: number;
  currency: string;
  payment_method: PaymentMethod;
  expires_at: string;
  requested_at: string;
}

export interface TripEvent {
  id: string;
  trip_id: string;
  actor_id: string | null;
  event_type: string;
  payload: Record<string, unknown>;
  created_at: string;
}

export interface Rating {
  id: string;
  trip_id: string;
  rater_id: string;
  ratee_id: string;
  score: number;
  comment: string;
  created_at: string;
}

export interface Coordinates {
  lat: number;
  lng: number;
}
