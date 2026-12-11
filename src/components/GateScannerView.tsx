import confetti from 'canvas-confetti';
import { Html5Qrcode } from 'html5-qrcode';
import {
  AlertTriangle,
  Camera,
  CameraOff,
  CheckCircle2,
  ImageUp,
  KeyRound,
  Minus,
  Plus,
  RotateCcw,
  Search,
  UserPlus,
  Users,
  Volume2,
  VolumeX,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { setGuestCheckInAsAdmin } from '../lib/adminAuth';
import {
  decodeQRPayload,
  formatTimestamp,
  getPassById,
} from '../lib/passService';
import type { GuestPass } from '../types';

interface GateScannerViewProps {
  isAdmin: boolean;
  onGoToAdmin: () => void;
  onCheckInUpdated?: () => void;
}

type VerificationState =
  | { kind: 'idle' }
  | { kind: 'loading'; rawCode: string }
  | { kind: 'verified'; pass: GuestPass; justConfirmedNow: boolean }
  | { kind: 'not_found'; rawCode: string }
  | { kind: 'error'; message: string };

export function GateScannerView({
  isAdmin,
  onGoToAdmin,
  onCheckInUpdated,
}: GateScannerViewProps) {
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const [manualCode, setManualCode] = useState('');
  const [result, setResult] = useState<VerificationState>({ kind: 'idle' });
  const [updatingCheckIn, setUpdatingCheckIn] = useState(false);

  // Entry count & member selection state for partial/extra check-in
  const [enteringNow, setEnteringNow] = useState<number>(1);
  const [selectedNames, setSelectedNames] = useState<string[]>([]);

  const [recentScans, setRecentScans] = useState<
    Array<{
      passId: string;
      familyName: string;
      guestName: string;
      entered: number;
      registered: number;
      extra: number;
      time: string;
    }>
  >([]);

  const scannerRef = useRef<Html5Qrcode | null>(null);
  const isVerifyingRef = useRef<boolean>(false);
  const lastScannedRef = useRef<{ code: string; at: number }>({ code: '', at: 0 });
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const resultPanelRef = useRef<HTMLDivElement | null>(null);

  const isFocusMode = result.kind !== 'idle';

  const speakConfirmation = useCallback(
    (text: string) => {
      if (!voiceEnabled || typeof window === 'undefined' || !('speechSynthesis' in window)) return;
      try {
        window.speechSynthesis.cancel();
        const utterance = new SpeechSynthesisUtterance(text);
        utterance.lang = 'en-IN';
        utterance.rate = 0.98;
        window.speechSynthesis.speak(utterance);
      } catch {
        // Ignore speech synthesis failures on restricted devices
      }
    },
    [voiceEnabled]
  );

  const stopCamera = useCallback(async () => {
    const instance = scannerRef.current;
    scannerRef.current = null;
    if (instance) {
      try {
        if (instance.isScanning) {
          await instance.stop();
        }
        instance.clear();
      } catch {
        // Ignore scanner stop cleanup errors
      }
    }
    setCameraActive(false);
  }, []);

  useEffect(() => {
    return () => {
      void stopCamera();
    };
  }, [stopCamera]);

  useEffect(() => {
    if (isFocusMode && resultPanelRef.current) {
      resultPanelRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [isFocusMode]);

  const initializePassControls = (pass: GuestPass) => {
    const totalReg = (pass.memberCount || 1) + (pass.kidsCount ?? 0);
    const alreadyIn = pass.checkedInCount ?? (pass.checkedIn ? totalReg : 0);
    const remaining = Math.max(1, totalReg - alreadyIn);
    setEnteringNow(remaining);
    setSelectedNames([]);
  };

  const verifyCode = useCallback(
    async (rawInput: string) => {
      if (isVerifyingRef.current) return;
      isVerifyingRef.current = true;

      // Stop live camera immediately upon scan so it never loops "Checking guest registry..."
      await stopCamera();

      try {
        const decoded = decodeQRPayload(rawInput);
        if (!decoded) {
          setResult({
            kind: 'not_found',
            rawCode: rawInput.slice(0, 60),
          });
          speakConfirmation('Invalid QR code. Guest pass not recognized.');
          return;
        }

        setResult({ kind: 'loading', rawCode: decoded.passId });

        const pass = await getPassById(decoded.passId);
        if (!pass) {
          setResult({ kind: 'not_found', rawCode: decoded.passId });
          speakConfirmation('Pass not found in guest list.');
          return;
        }

        initializePassControls(pass);

        setResult({
          kind: 'verified',
          pass,
          justConfirmedNow: false,
        });

        const totalReg = (pass.memberCount || 1) + (pass.kidsCount ?? 0);
        const alreadyIn = pass.checkedInCount ?? (pass.checkedIn ? totalReg : 0);
        const remaining = Math.max(0, totalReg - alreadyIn);

        if (alreadyIn > 0 && remaining > 0) {
          speakConfirmation(
            `${pass.guestName}. ${alreadyIn} already entered, ${remaining} remaining. Select entering count.`
          );
        } else if (alreadyIn >= totalReg && totalReg > 0) {
          speakConfirmation(
            `Already checked in. ${pass.guestName}, ${alreadyIn} of ${totalReg} entered.`
          );
        } else {
          speakConfirmation(
            `Pass verified. ${pass.guestName}, ${totalReg} registered. Confirm entering count.`
          );
        }
      } catch (err) {
        console.error('Verification lookup failed:', err);
        setResult({
          kind: 'error',
          message: 'Could not connect to guest database. Please check your internet connection.',
        });
      } finally {
        isVerifyingRef.current = false;
      }
    },
    [speakConfirmation, stopCamera]
  );

  const startCamera = useCallback(async () => {
    setCameraError(null);
    await stopCamera();

    try {
      const html5Qr = new Html5Qrcode('qr-reader-region');
      scannerRef.current = html5Qr;
      setCameraActive(true);

      await html5Qr.start(
        { facingMode: 'environment' },
        {
          fps: 10,
          qrbox: { width: 240, height: 240 },
        },
        (decodedText) => {
          const now = Date.now();
          if (
            isVerifyingRef.current ||
            (decodedText === lastScannedRef.current.code &&
              now - lastScannedRef.current.at < 3500)
          ) {
            return;
          }
          lastScannedRef.current = { code: decodedText, at: now };
          void verifyCode(decodedText);
        },
        () => {
          // Ignore per-frame decode misses
        }
      );
    } catch (err) {
      console.error('Camera start failed:', err);
      setCameraActive(false);
      scannerRef.current = null;
      setCameraError(
        'Camera permission denied or no camera available on this device. You can still upload a QR Pass image or enter the Pass ID below.'
      );
    }
  }, [stopCamera, verifyCode]);

  const handleImageUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setCameraError(null);
    await stopCamera();

    try {
      const tempScanner = new Html5Qrcode('qr-file-temp-region');
      const decodedText = await tempScanner.scanFile(file, false);
      tempScanner.clear();
      await verifyCode(decodedText);
    } catch (err) {
      console.error('QR image decode failed:', err);
      setResult({
        kind: 'error',
        message: 'Could not detect a valid QR code in that image. Try a clearer photo or enter the Pass ID.',
      });
    } finally {
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handleManualSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!manualCode.trim()) return;
    void verifyCode(manualCode);
  };

  const toggleNameSelection = (name: string) => {
    setSelectedNames((prev) => {
      const exists = prev.includes(name);
      const updated = exists ? prev.filter((n) => n !== name) : [...prev, name];
      if (updated.length > 0) {
        setEnteringNow(updated.length);
      }
      return updated;
    });
  };

  const handleConfirmEntry = async (pass: GuestPass) => {
    if (!isAdmin || enteringNow < 1) return;
    setUpdatingCheckIn(true);
    try {
      const updatedGuest = await setGuestCheckInAsAdmin(pass.passId, true, {
        enteringCount: enteringNow,
        selectedNames,
      });

      const totalReg = (updatedGuest.memberCount || 1) + (updatedGuest.kidsCount ?? 0);
      const totalIn = updatedGuest.checkedInCount ?? enteringNow;
      const extra = updatedGuest.extraGuestsCount ?? Math.max(0, totalIn - totalReg);

      setResult({
        kind: 'verified',
        pass: updatedGuest,
        justConfirmedNow: true,
      });

      setRecentScans((prev) => {
        const filtered = prev.filter((item) => item.passId !== updatedGuest.passId);
        return [
          {
            passId: updatedGuest.passId,
            familyName: updatedGuest.familyName,
            guestName: updatedGuest.guestName,
            entered: totalIn,
            registered: totalReg,
            extra,
            time: new Date().toLocaleTimeString('en-IN', {
              hour: '2-digit',
              minute: '2-digit',
            }),
          },
          ...filtered,
        ].slice(0, 8);
      });

      speakConfirmation(
        `Entry confirmed for ${enteringNow} ${enteringNow === 1 ? 'guest' : 'guests'}. Total entered ${totalIn} of ${totalReg}.`
      );

      if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        void confetti({
          particleCount: 40,
          spread: 55,
          origin: { y: 0.65 },
          colors: ['#10B981', '#D4AF37', '#F4F1EA'],
        });
      }

      initializePassControls(updatedGuest);
      onCheckInUpdated?.();
    } catch (err) {
      console.error('Check-in confirmation failed:', err);
      alert(err instanceof Error ? err.message : 'Could not confirm entry.');
    } finally {
      setUpdatingCheckIn(false);
    }
  };

  const handleResetCheckIn = async (pass: GuestPass) => {
    if (!isAdmin) return;
    setUpdatingCheckIn(true);
    try {
      const resetGuest = await setGuestCheckInAsAdmin(pass.passId, false, { reset: true });
      initializePassControls(resetGuest);
      setResult({
        kind: 'verified',
        pass: resetGuest,
        justConfirmedNow: false,
      });
      onCheckInUpdated?.();
    } catch (err) {
      console.error('Reset check-in failed:', err);
    } finally {
      setUpdatingCheckIn(false);
    }
  };

  const handleNextScan = () => {
    isVerifyingRef.current = false;
    lastScannedRef.current = { code: '', at: 0 };
    setResult({ kind: 'idle' });
    setManualCode('');
    window.scrollTo({ top: 0, behavior: 'smooth' });
    // Automatically restart live camera once scanner box is visible again
    window.setTimeout(() => {
      void startCamera();
    }, 120);
  };

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 sm:py-10 space-y-6">
      {/* Top Header — Automatically hides when a QR pass is scanned so entry recorder stays on top */}
      {!isFocusMode && (
        <div className="bg-[#060A1C]/82 backdrop-blur-md border border-[#D4AF37]/25 rounded-xl p-5 sm:p-6 flex flex-wrap items-end justify-between gap-4">
          <div className="space-y-1.5 max-w-2xl">
            <p className="text-xs font-semibold text-[#F6E29C]">Party Gate Verification</p>
            <h1 className="font-display text-3xl sm:text-5xl font-bold text-white">
              QR Code Confirmation Scanner
            </h1>
            <p className="text-sm font-medium text-[#D6DBE8] leading-relaxed">
              Scan any guest&apos;s QR code to verify their pass, record partial arrivals (e.g. 2
              of 6 arriving now), or log extra guests at the gate.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => setVoiceEnabled((v) => !v)}
              className="inline-flex items-center gap-2 px-3.5 py-2.5 text-xs font-medium text-[#F4F1EA] border border-white/15 rounded hover:bg-white/5 transition-colors whitespace-nowrap shrink-0"
            >
              {voiceEnabled ? (
                <>
                  <Volume2 className="w-4 h-4 text-[#D4AF37]" aria-hidden="true" />
                  <span>Voice Confirmation On</span>
                </>
              ) : (
                <>
                  <VolumeX className="w-4 h-4 text-[#A09B90]" aria-hidden="true" />
                  <span>Voice Muted</span>
                </>
              )}
            </button>
          </div>
        </div>
      )}

      {/* Admin Login Notice when not signed in */}
      {!isAdmin && (
        <div className="bg-[#0C122B]/84 backdrop-blur-md border border-[#D4AF37]/25 rounded-xl p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <p className="text-sm font-semibold text-white">
              Admin Sign-In Needed to Record Gate Entry Counts
            </p>
            <p className="text-xs text-[#D6DBE8]">
              Sign in on the Admin page to record arriving guest counts.
            </p>
          </div>
          <button
            type="button"
            onClick={onGoToAdmin}
            className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold bg-[#D4AF37] text-[#0B0C10] rounded hover:bg-[#E5C558] transition-colors whitespace-nowrap shrink-0"
          >
            <KeyRound className="w-4 h-4" aria-hidden="true" />
            <span>Admin Login</span>
          </button>
        </div>
      )}

      {/* Compact Sticky Bar when a QR is active (Only Scan Next + Voice toggle) */}
      {isFocusMode && (
        <div className="bg-[#060A1C]/90 backdrop-blur-md border border-[#D4AF37]/35 rounded-xl px-4 py-3 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={handleNextScan}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-bold bg-[#D4AF37] text-[#0B0C10] rounded hover:bg-[#E5C558] transition-colors"
          >
            <Camera className="w-4 h-4" />
            <span>Scan Next QR</span>
          </button>

          <button
            type="button"
            onClick={() => setVoiceEnabled((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#F4F1EA] border border-white/15 rounded hover:bg-white/5 transition-colors"
          >
            {voiceEnabled ? (
              <>
                <Volume2 className="w-3.5 h-3.5 text-[#D4AF37]" />
                <span>Voice On</span>
              </>
            ) : (
              <>
                <VolumeX className="w-3.5 h-3.5 text-[#A09B90]" />
                <span>Muted</span>
              </>
            )}
          </button>
        </div>
      )}

      {/* Main 2-Column Scanner & Confirmation Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 sm:gap-8 items-start">
        {/* Left: Scanner Controls (Auto-hides on mobile when a pass is scanned, stays on desktop) */}
        <div
          className={`lg:col-span-6 bg-[#0C122B]/78 backdrop-blur-md border border-[#D4AF37]/20 rounded-lg p-5 sm:p-6 space-y-5 ${
            isFocusMode ? 'hidden lg:block' : 'block'
          }`}
        >
          <div className="space-y-3">
            <div className="relative w-full min-h-[260px] bg-[#0B0C10] border border-white/10 rounded-lg overflow-hidden flex items-center justify-center">
              <div id="qr-reader-region" className="w-full" />
              <div id="qr-file-temp-region" className="hidden" />
              {!cameraActive && (
                <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center space-y-3">
                  <Camera className="w-8 h-8 text-[#D4AF37]" aria-hidden="true" />
                  <p className="text-sm font-medium text-[#F4F1EA]">Camera Scanner Ready</p>
                  <p className="text-xs text-[#A09B90] max-w-xs">
                    Start camera to scan guest QR passes live, or upload a saved pass PNG image.
                  </p>
                </div>
              )}
            </div>

            {cameraError && (
              <p className="text-xs text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded px-3.5 py-2.5">
                {cameraError}
              </p>
            )}

            <div className="flex flex-wrap items-center gap-3">
              {!cameraActive ? (
                <button
                  type="button"
                  onClick={() => void startCamera()}
                  className="flex-1 inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-semibold bg-[#D4AF37] text-[#0B0C10] rounded hover:bg-[#E5C558] transition-colors whitespace-nowrap"
                >
                  <Camera className="w-4 h-4" aria-hidden="true" />
                  <span>Start Live Camera</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void stopCamera()}
                  className="flex-1 inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-semibold bg-white/10 text-[#F4F1EA] border border-white/20 rounded hover:bg-white/15 transition-colors whitespace-nowrap"
                >
                  <CameraOff className="w-4 h-4" aria-hidden="true" />
                  <span>Stop Camera</span>
                </button>
              )}

              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                onChange={handleImageUpload}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center justify-center gap-2 px-4 py-3 text-sm font-medium text-[#F4F1EA] border border-white/15 rounded hover:bg-white/5 transition-colors whitespace-nowrap shrink-0"
              >
                <ImageUp className="w-4 h-4" aria-hidden="true" />
                <span>Scan QR Image</span>
              </button>
            </div>
          </div>

          {/* Manual Pass Code Entry */}
          <div className="border-t border-white/10 pt-4 space-y-2.5">
            <label
              htmlFor="manualPassCode"
              className="block text-xs font-medium text-[#D7D2C8]"
            >
              Or Verify Manually by Pass ID
            </label>
            <form onSubmit={handleManualSubmit} className="flex gap-2">
              <input
                id="manualPassCode"
                type="text"
                value={manualCode}
                onChange={(e) => setManualCode(e.target.value.toUpperCase())}
                placeholder="NY27-XXXXXX"
                maxLength={32}
                className="flex-1 px-3.5 py-2.5 text-sm font-mono uppercase bg-[#070B1C]/75 border border-white/15 rounded text-[#F4F1EA] placeholder:text-[#6B675E] focus:outline-none focus:border-[#D4AF37]"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium bg-white/10 text-[#F4F1EA] rounded hover:bg-white/15 transition-colors whitespace-nowrap shrink-0"
              >
                <Search className="w-4 h-4" aria-hidden="true" />
                <span>Verify</span>
              </button>
            </form>
          </div>
        </div>

        {/* Right: Gate Confirmation Result Panel */}
        <div ref={resultPanelRef} className="lg:col-span-6 space-y-6 scroll-mt-4">
          {result.kind === 'idle' && (
            <div className="bg-[#0C122B]/78 backdrop-blur-md border border-[#D4AF37]/20 rounded-lg p-8 text-center space-y-3 min-h-[260px] flex flex-col items-center justify-center">
              <p className="text-xs font-medium text-[#D4AF37]">Awaiting Scan</p>
              <h2 className="font-display text-2xl sm:text-3xl font-semibold text-[#F4F1EA]">
                Scan a Guest Pass to Confirm Entry
              </h2>
              <p className="text-sm text-[#A09B90] max-w-sm leading-relaxed">
                Scan any guest&apos;s QR code to select how many guests are entering now (partial
                group or extra guests) and save the exact record.
              </p>
            </div>
          )}

          {result.kind === 'loading' && (
            <div className="bg-[#0C122B]/78 backdrop-blur-md border border-[#D4AF37]/20 rounded-lg p-8 text-center space-y-3 min-h-[260px] flex flex-col items-center justify-center">
              <p className="font-mono text-sm text-[#D4AF37]">{result.rawCode}</p>
              <p className="text-sm text-[#A09B90]">Checking guest registry...</p>
            </div>
          )}

          {result.kind === 'verified' && (() => {
            const pass = result.pass;
            const totalRegistered = (pass.memberCount || 1) + (pass.kidsCount ?? 0);
            const alreadyEntered = pass.checkedInCount ?? (pass.checkedIn ? totalRegistered : 0);
            const remainingCount = Math.max(0, totalRegistered - alreadyEntered);
            const projectedTotal = alreadyEntered + enteringNow;
            const projectedExtra = Math.max(0, projectedTotal - totalRegistered);
            const projectedAbsent = Math.max(0, totalRegistered - projectedTotal);

            const allPassNames = [
              pass.guestName,
              ...(pass.memberNames || []),
              ...(pass.kidNames || []),
            ].filter((v, idx, arr) => Boolean(v) && arr.indexOf(v) === idx);
            const alreadyCheckedNames = new Set(pass.checkedInNames || []);

            return (
              <div
                className={`rounded-lg border p-5 sm:p-7 space-y-5 ${
                  alreadyEntered >= totalRegistered
                    ? 'bg-[#181510] border-amber-500/45'
                    : 'bg-[#0F1A15] border-emerald-500/45'
                }`}
              >
                {/* Top Status Header */}
                <div className="flex items-start justify-between gap-4 border-b border-white/10 pb-4">
                  <div className="flex items-start gap-3">
                    {alreadyEntered >= totalRegistered ? (
                      <AlertTriangle
                        className="w-6 h-6 text-amber-400 shrink-0 mt-0.5"
                        aria-hidden="true"
                      />
                    ) : (
                      <CheckCircle2
                        className="w-6 h-6 text-emerald-400 shrink-0 mt-0.5"
                        aria-hidden="true"
                      />
                    )}
                    <div className="space-y-0.5">
                      <p
                        className={`text-xs sm:text-sm font-semibold ${
                          alreadyEntered >= totalRegistered ? 'text-amber-300' : 'text-emerald-400'
                        }`}
                      >
                        {result.justConfirmedNow
                          ? `Entry Recorded! (${alreadyEntered} of ${totalRegistered} Checked In)`
                          : alreadyEntered > 0 && remainingCount > 0
                            ? `Partial Entry Active · ${alreadyEntered} Entered, ${remainingCount} Remaining`
                            : alreadyEntered >= totalRegistered
                              ? `All ${totalRegistered} Registered Guests Entered (Can Still Add Extra)`
                              : 'Verified Guest Pass — Ready for Gate Entry'}
                      </p>
                      <h2 className="font-display text-3xl sm:text-4xl font-semibold text-[#F4F1EA]">
                        {pass.guestName}
                      </h2>
                    </div>
                  </div>
                </div>

                {/* Guest & Count Summary Grid */}
                <div className="grid grid-cols-3 gap-3 text-sm bg-black/25 p-3.5 rounded-lg border border-white/10">
                  <div>
                    <p className="text-[11px] text-[#A09B90]">Registered</p>
                    <p className="font-mono text-lg sm:text-xl font-bold text-[#D4AF37] tabular-nums mt-0.5">
                      {totalRegistered}{' '}
                      <span className="text-[11px] font-sans font-normal text-[#C8C3B8]">
                        ({pass.memberCount}A+{pass.kidsCount ?? 0}K)
                      </span>
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] text-[#A09B90]">Entered</p>
                    <p className="font-mono text-lg sm:text-xl font-bold text-emerald-400 tabular-nums mt-0.5">
                      {alreadyEntered}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] text-[#A09B90]">Status</p>
                    <p className="font-mono text-lg sm:text-xl font-bold text-[#F4F1EA] tabular-nums mt-0.5">
                      {alreadyEntered <= totalRegistered ? (
                        <span>{remainingCount} Left</span>
                      ) : (
                        <span className="text-amber-300">
                          +{alreadyEntered - totalRegistered} Extra
                        </span>
                      )}
                    </p>
                  </div>
                </div>

                {/* Interactive Entry Count Selector (For Partial or Extra Guests) */}
                {isAdmin && (
                  <div className="bg-[#0B0C10]/85 border border-[#D4AF37]/35 rounded-lg p-4 sm:p-5 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <p className="text-sm font-semibold text-[#F4F1EA] flex items-center gap-2">
                          <Users className="w-4 h-4 text-[#D4AF37]" />
                          <span>How Many Guests Entering Now?</span>
                        </p>
                        <p className="text-xs text-[#A09B90] mt-0.5">
                          Adjust count for partial or extra guests.
                        </p>
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setEnteringNow((c) => Math.max(1, c - 1))}
                          className="w-9 h-9 rounded bg-white/10 hover:bg-white/20 text-white flex items-center justify-center transition-colors"
                          aria-label="Decrease entering count"
                        >
                          <Minus className="w-4 h-4" />
                        </button>
                        <input
                          type="number"
                          min={1}
                          max={30}
                          value={enteringNow}
                          onChange={(e) =>
                            setEnteringNow(Math.max(1, Math.min(30, Number(e.target.value) || 1)))
                          }
                          className="w-16 h-9 text-center font-mono text-lg font-bold bg-[#070B1C] border border-[#D4AF37]/50 rounded text-[#F4F1EA]"
                        />
                        <button
                          type="button"
                          onClick={() => setEnteringNow((c) => Math.min(30, c + 1))}
                          className="w-9 h-9 rounded bg-white/10 hover:bg-white/20 text-white flex items-center justify-center transition-colors"
                          aria-label="Increase entering count"
                        >
                          <Plus className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    {/* Quick Preset Pills */}
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="text-[#A09B90]">Quick:</span>
                      {[1, 2, 3, 4, remainingCount > 0 ? remainingCount : null]
                        .filter((v, i, a): v is number => v !== null && a.indexOf(v) === i)
                        .map((num) => (
                          <button
                            key={num}
                            type="button"
                            onClick={() => setEnteringNow(num)}
                            className={`px-2.5 py-1 rounded font-mono border transition-colors ${
                              enteringNow === num
                                ? 'bg-[#D4AF37] text-[#0B0C10] border-[#D4AF37] font-semibold'
                                : 'border-white/15 text-[#C8C3B8] hover:bg-white/10'
                            }`}
                          >
                            {num === remainingCount && remainingCount > 1
                              ? `All (${num})`
                              : `+${num}`}
                          </button>
                        ))}
                    </div>

                    {/* Live Impact Preview Banner */}
                    {projectedExtra > 0 ? (
                      <div className="flex items-center gap-2 text-xs text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded px-3 py-2">
                        <UserPlus className="w-4 h-4 shrink-0" />
                        <span>
                          Recording <strong>{projectedExtra} Extra Guest(s)</strong> above{' '}
                          {totalRegistered} registered (Total: {projectedTotal}).
                        </span>
                      </div>
                    ) : projectedAbsent > 0 ? (
                      <div className="text-xs text-sky-300 bg-sky-500/10 border border-sky-500/30 rounded px-3 py-2">
                        Partial Entry: <strong>{projectedTotal}</strong> of {totalRegistered}{' '}
                        entered · <strong>{projectedAbsent}</strong> pending.
                      </div>
                    ) : (
                      <div className="text-xs text-emerald-300 bg-emerald-500/10 border border-emerald-500/30 rounded px-3 py-2">
                        Full Group Entry: All <strong>{totalRegistered}</strong> guests marked
                        completed.
                      </div>
                    )}

                    {/* Optional Member Name Checkboxes */}
                    {allPassNames.length > 0 && (
                      <div className="border-t border-white/10 pt-3 space-y-2">
                        <p className="text-xs text-[#A09B90]">
                          Tick Arriving Names (auto-updates count):
                        </p>
                        <div className="flex flex-wrap gap-2">
                          {allPassNames.map((name) => {
                            const doneBefore = alreadyCheckedNames.has(name);
                            const isChecked = doneBefore || selectedNames.includes(name);
                            return (
                              <button
                                key={name}
                                type="button"
                                disabled={doneBefore}
                                onClick={() => toggleNameSelection(name)}
                                className={`px-2.5 py-1 rounded text-xs border transition-colors ${
                                  doneBefore
                                    ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300 opacity-75 cursor-default'
                                    : isChecked
                                      ? 'bg-[#D4AF37]/20 border-[#D4AF37] text-[#F6E29C]'
                                      : 'border-white/15 text-[#C8C3B8] hover:bg-white/5'
                                }`}
                              >
                                {isChecked ? '✓ ' : '+ '}
                                {name}
                                {doneBefore ? ' (In)' : ''}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    <button
                      type="button"
                      disabled={updatingCheckIn}
                      onClick={() => handleConfirmEntry(pass)}
                      className="w-full py-3.5 text-sm font-bold bg-emerald-500 text-[#0B0C10] rounded hover:bg-emerald-400 transition-colors"
                    >
                      {updatingCheckIn
                        ? 'Saving Entry...'
                        : `Confirm Entry for ${enteringNow} ${enteringNow === 1 ? 'Guest' : 'Guests'}`}
                    </button>
                  </div>
                )}

                {/* Accompanying Member & Kid Names (Always Visible Even Without Admin Login) */}
                {((pass.memberNames && pass.memberNames.length > 0) ||
                  (pass.kidNames && pass.kidNames.length > 0)) && (
                  <div className="border-t border-white/10 pt-3 space-y-2 text-xs">
                    {pass.memberNames && pass.memberNames.length > 0 && (
                      <div>
                        <p className="text-[#A09B90]">Accompanying Members</p>
                        <p className="text-sm text-[#F4F1EA] mt-0.5">
                          {pass.memberNames.join(', ')}
                        </p>
                      </div>
                    )}
                    {pass.kidNames && pass.kidNames.length > 0 && (
                      <div>
                        <p className="text-[#A09B90]">Kids</p>
                        <p className="text-sm text-[#F4F1EA] mt-0.5">
                          {pass.kidNames.join(', ')}
                        </p>
                      </div>
                    )}
                  </div>
                )}

                {/* Employee / Pass Details */}
                <div className="grid grid-cols-2 gap-4 text-xs border-t border-white/10 pt-3">
                  <div>
                    <p className="text-[#A09B90]">Emp Code &amp; Department</p>
                    <p className="text-sm font-medium text-[#F4F1EA] mt-0.5">
                      {pass.empCode || '—'}
                      {pass.department ? ` · ${pass.department}` : ''}
                    </p>
                  </div>
                  <div>
                    <p className="text-[#A09B90]">Pass ID</p>
                    <p className="font-mono text-sm text-[#F4F1EA] mt-0.5">{pass.passId}</p>
                  </div>
                </div>

                {/* Footer Actions */}
                <div className="border-t border-white/10 pt-3 flex flex-wrap items-center justify-between gap-3">
                  <div className="text-xs text-[#A09B90]">
                    {pass.checkedIn ? (
                      <span className="text-emerald-400 font-medium">
                        Last Entry: {formatTimestamp(pass.lastCheckinAt || pass.checkedInAt)}
                      </span>
                    ) : (
                      <span>Not checked in yet</span>
                    )}
                  </div>

                  <div className="flex items-center gap-2.5">
                    {isAdmin && alreadyEntered > 0 && (
                      <button
                        type="button"
                        disabled={updatingCheckIn}
                        onClick={() => handleResetCheckIn(pass)}
                        className="px-3 py-2 text-xs font-medium text-red-300 border border-red-500/30 rounded hover:bg-red-500/10 transition-colors whitespace-nowrap"
                      >
                        Reset Entry
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={handleNextScan}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold bg-[#D4AF37] text-[#0B0C10] rounded hover:bg-[#E5C558] transition-colors whitespace-nowrap"
                    >
                      <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Next Scan</span>
                    </button>
                  </div>
                </div>
              </div>
            );
          })()}

          {result.kind === 'not_found' && (
            <div className="bg-[#1C1113] border border-red-500/45 rounded-lg p-6 space-y-4">
              <div className="flex items-start gap-3">
                <XCircle className="w-7 h-7 text-red-400 shrink-0 mt-0.5" aria-hidden="true" />
                <div className="space-y-1">
                  <p className="text-sm font-semibold text-red-400">
                    Unverified Pass — Not Found
                  </p>
                  <h2 className="font-display text-2xl sm:text-3xl font-semibold text-[#F4F1EA]">
                    Guest Not Registered
                  </h2>
                </div>
              </div>
              <p className="text-sm text-[#C8C3B8] leading-relaxed">
                No invitation pass matches{' '}
                <span className="font-mono text-[#F4F1EA]">{result.rawCode}</span>. Ask the guest to
                register via the invitation link to generate a valid QR Pass.
              </p>
              <button
                type="button"
                onClick={handleNextScan}
                className="px-4 py-2.5 text-xs font-bold bg-[#D4AF37] text-[#0B0C10] rounded hover:bg-[#E5C558] transition-colors whitespace-nowrap"
              >
                Scan Another Pass
              </button>
            </div>
          )}

          {result.kind === 'error' && (
            <div className="bg-[#1C1113] border border-red-500/45 rounded-lg p-6 space-y-3">
              <p className="text-sm font-semibold text-red-400">Scanner Error</p>
              <p className="text-sm text-[#C8C3B8]">{result.message}</p>
              <button
                type="button"
                onClick={handleNextScan}
                className="px-4 py-2 text-xs font-bold bg-[#D4AF37] text-[#0B0C10] rounded hover:bg-[#E5C558] transition-colors"
              >
                Try Again
              </button>
            </div>
          )}

          {/* Recent Scans Log */}
          {recentScans.length > 0 && (
            <div className="bg-[#0C122B]/78 backdrop-blur-md border border-[#D4AF37]/20 rounded-lg p-5 space-y-3">
              <h3 className="text-xs font-semibold text-[#A09B90]">
                Recent Gate Entries (This Session)
              </h3>
              <div className="divide-y divide-white/8">
                {recentScans.map((scan) => (
                  <div
                    key={scan.passId}
                    className="py-2.5 flex items-center justify-between gap-4 text-sm"
                  >
                    <div className="min-w-0">
                      <p className="font-medium text-[#F4F1EA] truncate">{scan.guestName}</p>
                      <p className="text-xs text-[#A09B90] truncate">
                        {scan.passId} · Entered:{' '}
                        <span className="text-emerald-400 font-semibold">
                          {scan.entered}/{scan.registered}
                        </span>
                        {scan.extra > 0 ? ` (+${scan.extra} Extra)` : ''}
                      </p>
                    </div>
                    <span className="font-mono text-xs text-[#A09B90] tabular-nums shrink-0">
                      {scan.time}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
