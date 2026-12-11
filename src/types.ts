import type { Timestamp } from 'firebase/firestore';

export type FoodPreference = 'Veg' | 'Non-Veg' | 'Both' | 'Jain';
export type GuestSource = 'web_form' | 'google_form' | 'host_manual';
export type CheckInStatus = 'pending' | 'partial' | 'completed' | 'over_limit';
export type AppTab = 'invitation' | 'rsvp' | 'scanner' | 'host';

export const HOST_ADMIN_EMAIL = 'ashishpradhan0311@gmail.com';
export const JK_CEMENT_LOGO = '/assets/aistudio/image_db2d8ba6.png';
export const PUBLIC_APP_URL = (
  import.meta.env.VITE_PUBLIC_APP_URL || 'https://jkcementnewyear2027.vercel.app'
).replace(/\/+$/, '');

export interface PartyConfig {
  eventTitle: string;
  hostName: string;
  eventDate: string;
  eventTime: string;
  venueName: string;
  venueAddress: string;
  dressCode: string;
  welcomeNote: string;
  googleFormUrl: string;
  updatedAt?: Timestamp | null;
}

export const DEFAULT_PARTY_CONFIG: PartyConfig = {
  eventTitle: 'New Year 2027 Grand Celebration',
  hostName: 'JK Cement Ujjain Family',
  eventDate: 'Thursday, 31 December 2026',
  eventTime: '8:00 PM onwards till Midnight Countdown',
  venueName: 'JK Cement Ujjain Celebration Lawn',
  venueAddress: 'JK Cement Ujjain Campus · Entry via Official QR Pass',
  dressCode: 'Festive Evening / Smart Traditional',
  welcomeNote:
    'Warmest greetings to the entire JK Cement Ujjain Family! Join us with your loved ones to welcome 2027 in grand style. Complete your registration below to receive your official QR Gate Pass.',
  googleFormUrl: '',
};

export interface HostSettings {
  hostEmail?: string;
  googleFormId?: string;
  googleFormUrl?: string;
  googleFormEditUrl?: string;
  googleSheetId?: string;
  googleSheetUrl?: string;
  googleSheetTabName?: string;
  updatedAt?: Timestamp | null;
}

export interface GuestPass {
  passId: string;
  guestName: string;
  familyName: string;
  memberCount: number;
  kidsCount?: number;
  empCode?: string;
  department?: string;
  memberNames?: string[];
  kidNames?: string[];
  foodPreference: FoodPreference;
  checkedIn: boolean;
  checkedInAt?: Timestamp | string | null;
  checkedInCount?: number;
  extraGuestsCount?: number;
  checkinStatus?: CheckInStatus;
  lastCheckinAt?: string | null;
  checkedInNames?: string[];
  syncedToGoogle: boolean;
  source: GuestSource;
  createdAt?: Timestamp | string | null;
}

export interface PassContact {
  passId: string;
  phone: string;
  note: string;
  createdAt?: Timestamp | string | null;
}

export interface GuestRecord extends GuestPass {
  phone?: string;
  note?: string;
}

export interface DecodedQRPayload {
  passId: string;
  familyName?: string;
  guestName?: string;
  memberCount?: number;
}
