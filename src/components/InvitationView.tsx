import confetti from 'canvas-confetti';
import { ArrowRight, Minus, Plus, Search } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useState, type FormEvent } from 'react';
import {
  formatFirestoreUserError,
  getPassById,
  normalizePassId,
  registerGuestPass,
} from '../lib/passService';
import { JK_CEMENT_LOGO, type GuestPass, type PartyConfig } from '../types';
import { QRPassCard } from './QRPassCard';

const LOUNGE_IMAGE = '/src/assets/images/venue_lounge_ambiance_1796641264838.jpg';

const AMBIENT_EMBERS = [
  { left: '12%', bottom: '18%', size: 4, duration: '6.8s', delay: '0s' },
  { left: '26%', bottom: '10%', size: 3, duration: '8.2s', delay: '1.2s' },
  { left: '44%', bottom: '22%', size: 5, duration: '7.4s', delay: '2.1s' },
  { left: '61%', bottom: '12%', size: 3, duration: '6.5s', delay: '0.7s' },
  { left: '76%', bottom: '25%', size: 4, duration: '8.8s', delay: '1.8s' },
  { left: '88%', bottom: '14%', size: 5, duration: '7.1s', delay: '2.9s' },
];

interface InvitationViewProps {
  partyConfig: PartyConfig;
  initialPass: GuestPass | null;
  focusRsvp?: boolean;
  onPassCreated: (pass: GuestPass) => void;
}

interface CountdownParts {
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
  isMidnightReached: boolean;
}

function getCountdownTo2027(): CountdownParts {
  // Midnight 1 January 2027 in India Standard Time (Ujjain)
  const target = new Date('2027-01-01T00:00:00+05:30').getTime();
  const diff = Math.max(0, target - Date.now());
  const days = Math.floor(diff / (1000 * 60 * 60 * 24));
  const hours = Math.floor((diff / (1000 * 60 * 60)) % 24);
  const minutes = Math.floor((diff / (1000 * 60)) % 60);
  const seconds = Math.floor((diff / 1000) % 60);
  return { days, hours, minutes, seconds, isMidnightReached: diff === 0 };
}

export function InvitationView({
  partyConfig,
  initialPass,
  focusRsvp = false,
  onPassCreated,
}: InvitationViewProps) {
  const [countdown, setCountdown] = useState<CountdownParts>(getCountdownTo2027);
  const [loungeImgFailed, setLoungeImgFailed] = useState(false);

  // RSVP Form State (By default: 1 Adult, 0 Kids)
  const [guestName, setGuestName] = useState('');
  const [empCode, setEmpCode] = useState('');
  const [department, setDepartment] = useState('');
  const [memberCount, setMemberCount] = useState(1);
  const [memberNames, setMemberNames] = useState<string[]>([]);
  const [kidsCount, setKidsCount] = useState(0);
  const [kidNames, setKidNames] = useState<string[]>([]);
  const [phone, setPhone] = useState('');
  const [note, setNote] = useState('');
  const
