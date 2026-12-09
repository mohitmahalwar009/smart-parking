import React, { useState } from 'react';
import { CheckCircle2, Compass, Heart, MapPin, Navigation, Sparkles, X } from 'lucide-react';
import { useSmartParkStore } from '../../store/useSmartParkStore';
import { apiFetch } from '../../lib/api';
import { Button } from '../ui/Primitives';

const DRIVER_STEPS = [
  {
    title: 'Interactive 3D Campus Map',
    description:
      'Drag to orbit, scroll to zoom toward your cursor, or use the bottom dock presets. Green bays are available, amber are reserved, and red are occupied.',
    icon: Compass,
    preset: 'isometric' as const,
  },
  {
    title: 'Reserve Slot & Smart Suggestions',
    description:
      'Pick your vehicle and time window on Reserve Slot to get the top 3 conflict-free bays scored transparently by distance, compatibility, and favourites.',
    icon: Sparkles,
    preset: 'top' as const,
  },
  {
    title: 'Private Favourites',
    description:
      'Star any bay or zone to see gold markers on your 3D map and reserve your preferred bay in one click whenever it is free.',
    icon: Heart,
    preset: 'isometric' as const,
  },
  {
    title: 'In-App Reminders',
    description:
      'SmartPark generates in-app reminders before your booking starts or ends. No SMS or push notifications are sent.',
    icon: CheckCircle2,
    preset: 'isometric' as const,
  },
  {
    title: 'Find My Car (Record-Based)',
    description:
      'Once an attendant records your entry at the gate, Find My Car flies the camera to your bay and draws a route trace from your chosen campus building.',
    icon: Navigation,
    preset: 'street' as const,
  },
];

const ATTENDANT_STEPS = [
  {
    title: 'Arrivals Queue',
    description:
      'Review upcoming and active bookings in the entry window and record arrival with one click.',
    icon: MapPin,
  },
  {
    title: 'Inside Now & Overstays',
    description:
      'Monitor vehicles manually recorded inside, spot overstays highlighted in red, and confirm exits cleanly.',
    icon: CheckCircle2,
  },
  {
    title: 'Global Search (/)',
    description:
      'Press / anywhere in the console to search by plate number, reservation ID, bay label, or driver name.',
    icon: Compass,
  },
];

export const OnboardingTour: React.FC<{
  forceOpen?: boolean;
  onClose?: () => void;
}> = ({ forceOpen = false, onClose }) => {
  const user = useSmartParkStore((s) => s.user);
  const setUser = useSmartParkStore((s) => s.setUser);
  const triggerCameraPreset = useSmartParkStore((s) => s.triggerCameraPreset);
  const [stepIdx, setStepIdx] = useState(0);

  if (!user) return null;
  const shouldShow = forceOpen || !user.preferences.onboarding_completed;
  if (!shouldShow) return null;

  const isDriver = user.role === 'driver';
  const steps = isDriver ? DRIVER_STEPS : ATTENDANT_STEPS;
  const current = steps[stepIdx] ?? steps[0];
  const Icon = current.icon;

  const finishTour = async () => {
    try {
      const res = await apiFetch<{ user: typeof user }>('/api/profile', {
        method: 'PATCH',
        body: JSON.stringify({ preferences: { onboarding_completed: true } }),
      });
      setUser(res.user);
    } catch {
      setUser({
        ...user,
        preferences: { ...user.preferences, onboarding_completed: true },
      });
    }
    onClose?.();
  };

  const handleNext = () => {
    if (stepIdx < steps.length - 1) {
      const next = stepIdx + 1;
      setStepIdx(next);
      if (isDriver && 'preset' in DRIVER_STEPS[next]) {
        triggerCameraPreset(DRIVER_STEPS[next].preset);
      }
    } else {
      finishTour();
    }
  };

  return (
    <div
      role="dialog"
      aria-label="Welcome tour"
      className="fixed bottom-20 md:bottom-6 left-4 right-4 md:left-auto md:right-6 md:w-96 z-40 sp-card p-5 shadow-2xl border-[#168BFF]/40"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="h-9 w-9 rounded-lg bg-[#168BFF]/15 text-[#168BFF] flex items-center justify-center shrink-0">
            <Icon className="h-4 w-4" />
          </div>
          <div>
            <p className="text-[11px] font-mono text-[var(--sp-text-muted)]">
              Step {stepIdx + 1} of {steps.length}
            </p>
            <h3 className="text-sm font-bold text-[var(--sp-text)]">{current.title}</h3>
          </div>
        </div>
        <button
          type="button"
          onClick={finishTour}
          aria-label="Skip tour"
          className="text-[var(--sp-text-muted)] hover:text-[var(--sp-text)] p-1"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <p className="text-xs text-[var(--sp-text-muted)] mt-3 leading-relaxed">
        {current.description}
      </p>

      <div className="mt-4 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={finishTour}
          className="text-xs font-medium text-[var(--sp-text-muted)] hover:text-[var(--sp-text)]"
        >
          Skip tour
        </button>
        <div className="flex items-center gap-2">
          {stepIdx > 0 && (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => setStepIdx((i) => Math.max(0, i - 1))}
            >
              Back
            </Button>
          )}
          <Button size="sm" variant={isDriver ? 'primary' : 'teal'} onClick={handleNext}>
            {stepIdx === steps.length - 1 ? 'Done' : 'Next'}
          </Button>
        </div>
      </div>
    </div>
  );
};
