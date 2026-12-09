import React, { useEffect, useId, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  Info,
  Loader2,
  X,
  XCircle,
} from 'lucide-react';
import { ReservationStatus, MapSlotState } from '../../shared/parking';

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger' | 'teal';
  size?: 'sm' | 'md' | 'lg';
  loading?: boolean;
}

export const Button: React.FC<ButtonProps> = ({
  variant = 'primary',
  size = 'md',
  loading = false,
  disabled,
  className = '',
  children,
  ...rest
}) => {
  const sizes = {
    sm: 'px-3 py-1.5 text-xs',
    md: 'px-4 py-2 text-sm',
    lg: 'px-5 py-2.5 text-sm',
  };
  const variants = {
    primary:
      'bg-[#168BFF] hover:bg-[#0F76E0] text-white border border-transparent shadow-sm active:scale-[0.98]',
    teal:
      'bg-[#0D9488] hover:bg-[#0F766E] text-white border border-transparent shadow-sm active:scale-[0.98]',
    secondary:
      'bg-[var(--sp-surface-elevated)] hover:bg-slate-200/70 dark:hover:bg-slate-700/60 text-[var(--sp-text)] border border-[var(--sp-border)] active:scale-[0.98]',
    ghost:
      'bg-transparent hover:bg-slate-200/60 dark:hover:bg-slate-800/60 text-[var(--sp-text)] border border-transparent',
    danger:
      'bg-red-600 hover:bg-red-700 text-white border border-transparent shadow-sm active:scale-[0.98]',
  };

  return (
    <button
      disabled={disabled || loading}
      className={`inline-flex items-center justify-center gap-2 rounded-lg font-medium whitespace-nowrap shrink-0 transition-all duration-150 disabled:opacity-55 disabled:pointer-events-none ${sizes[size]} ${variants[variant]} ${className}`}
      {...rest}
    >
      {loading && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
      {children}
    </button>
  );
};

export const IconButton: React.FC<
  React.ButtonHTMLAttributes<HTMLButtonElement> & { label: string }
> = ({ label, className = '', children, ...rest }) => (
  <button
    type="button"
    aria-label={label}
    title={label}
    className={`inline-flex h-9 w-9 items-center justify-center rounded-lg border border-[var(--sp-border)] bg-[var(--sp-surface)] text-[var(--sp-text)] hover:bg-[var(--sp-surface-elevated)] transition-colors shrink-0 ${className}`}
    {...rest}
  >
    {children}
  </button>
);

export const FormField: React.FC<{
  label: string;
  htmlFor?: string;
  error?: string;
  hint?: string;
  required?: boolean;
  children: React.ReactNode;
}> = ({ label, htmlFor, error, hint, required, children }) => {
  return (
    <div className="space-y-1.5">
      <label
        htmlFor={htmlFor}
        className="block text-xs font-semibold text-[var(--sp-text)]"
      >
        {label}
        {required && <span className="text-red-500 ml-0.5">*</span>}
      </label>
      {children}
      {hint && !error && (
        <p className="text-xs text-[var(--sp-text-muted)]">{hint}</p>
      )}
      {error && (
        <p role="alert" className="flex items-center gap-1.5 text-xs text-red-600 dark:text-red-400 font-medium">
          <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </p>
      )}
    </div>
  );
};

export const Input = React.forwardRef<
  HTMLInputElement,
  React.InputHTMLAttributes<HTMLInputElement> & { hasError?: boolean }
>(({ className = '', hasError, ...rest }, ref) => (
  <input
    ref={ref}
    data-cursor-input="true"
    className={`w-full rounded-lg border px-3 py-2 text-sm bg-[var(--sp-surface)] text-[var(--sp-text)] placeholder:text-[var(--sp-text-muted)]/70 transition-colors focus:outline-none focus:ring-2 focus:ring-[#168BFF]/40 ${
      hasError
        ? 'border-red-500 focus:border-red-500'
        : 'border-[var(--sp-border)] focus:border-[#168BFF]'
    } ${className}`}
    {...rest}
  />
));
Input.displayName = 'Input';

export const PasswordInput: React.FC<
  React.InputHTMLAttributes<HTMLInputElement> & { hasError?: boolean }
> = ({ className = '', hasError, onKeyUp, onKeyDown, ...rest }) => {
  const [visible, setVisible] = useState(false);
  const [capsLock, setCapsLock] = useState(false);

  const checkCaps = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.getModifierState) {
      setCapsLock(e.getModifierState('CapsLock'));
    }
  };

  return (
    <div className="space-y-1">
      <div className="relative">
        <Input
          type={visible ? 'text' : 'password'}
          hasError={hasError}
          className={`pr-10 ${className}`}
          onKeyUp={(e) => {
            checkCaps(e);
            onKeyUp?.(e);
          }}
          onKeyDown={(e) => {
            checkCaps(e);
            onKeyDown?.(e);
          }}
          {...rest}
        />
        <button
          type="button"
          onClick={() => setVisible((v) => !v)}
          aria-label={visible ? 'Hide password' : 'Show password'}
          className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded text-[var(--sp-text-muted)] hover:text-[var(--sp-text)] transition-colors"
        >
          {visible ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
        </button>
      </div>
      {capsLock && (
        <p className="flex items-center gap-1 text-xs text-amber-600 dark:text-amber-400">
          <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Caps Lock is on</span>
        </p>
      )}
    </div>
  );
};

export const Select: React.FC<
  React.SelectHTMLAttributes<HTMLSelectElement> & { hasError?: boolean }
> = ({ className = '', hasError, children, ...rest }) => (
  <select
    className={`w-full rounded-lg border px-3 py-2 text-sm bg-[var(--sp-surface)] text-[var(--sp-text)] transition-colors focus:outline-none focus:ring-2 focus:ring-[#168BFF]/40 ${
      hasError ? 'border-red-500' : 'border-[var(--sp-border)] focus:border-[#168BFF]'
    } ${className}`}
    {...rest}
  >
    {children}
  </select>
);

export const Toggle: React.FC<{
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  description?: string;
  disabled?: boolean;
}> = ({ checked, onChange, label, description, disabled }) => {
  const id = useId();
  return (
    <div className="flex items-center justify-between gap-4 py-1.5">
      <div>
        <label htmlFor={id} className="text-sm font-medium text-[var(--sp-text)] cursor-pointer">
          {label}
        </label>
        {description && <p className="text-xs text-[var(--sp-text-muted)]">{description}</p>}
      </div>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
          checked ? 'bg-[#168BFF]' : 'bg-slate-300 dark:bg-slate-700'
        } disabled:opacity-50`}
      >
        <span
          className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
            checked ? 'translate-x-6' : 'translate-x-1'
          }`}
        />
      </button>
    </div>
  );
};

export const StatusBadge: React.FC<{
  status: ReservationStatus | MapSlotState | 'overstay';
  labelOverride?: string;
}> = ({ status, labelOverride }) => {
  const map: Record<
    string,
    { label: string; cls: string; Icon: React.ComponentType<{ className?: string }> }
  > = {
    available: {
      label: 'Available',
      cls: 'text-emerald-700 dark:text-emerald-300 bg-emerald-500/10 border-emerald-500/30',
      Icon: CheckCircle2,
    },
    reserved: {
      label: 'Reserved',
      cls: 'text-amber-700 dark:text-amber-300 bg-amber-500/10 border-amber-500/30',
      Icon: Clock,
    },
    occupied: {
      label: 'Occupied',
      cls: 'text-red-700 dark:text-red-300 bg-red-500/10 border-red-500/30',
      Icon: AlertCircle,
    },
    upcoming: {
      label: 'Upcoming',
      cls: 'text-amber-700 dark:text-amber-300 bg-amber-500/10 border-amber-500/30',
      Icon: Clock,
    },
    active: {
      label: 'Active',
      cls: 'text-sky-700 dark:text-sky-300 bg-sky-500/10 border-sky-500/30',
      Icon: CheckCircle2,
    },
    completed: {
      label: 'Completed',
      cls: 'text-emerald-700 dark:text-emerald-300 bg-emerald-500/10 border-emerald-500/30',
      Icon: CheckCircle2,
    },
    no_show: {
      label: 'No-show',
      cls: 'text-slate-700 dark:text-slate-300 bg-slate-500/10 border-slate-500/30',
      Icon: AlertTriangle,
    },
    cancelled: {
      label: 'Cancelled',
      cls: 'text-red-700 dark:text-red-300 bg-red-500/10 border-red-500/30',
      Icon: XCircle,
    },
    overstay: {
      label: 'Overstay',
      cls: 'text-red-700 dark:text-red-300 bg-red-500/15 border-red-500/40',
      Icon: AlertTriangle,
    },
  };
  const cfg = map[status] ?? map.available;
  const Icon = cfg.Icon;
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md border text-xs font-semibold whitespace-nowrap shrink-0 ${cfg.cls}`}
    >
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>{labelOverride ?? cfg.label}</span>
    </span>
  );
};

export const Card: React.FC<{
  className?: string;
  children: React.ReactNode;
}> = ({ className = '', children }) => (
  <div className={`sp-card p-5 ${className}`}>{children}</div>
);

export const StatCard: React.FC<{
  label: string;
  value: string | number;
  subtext?: string;
  icon?: React.ReactNode;
  accentClass?: string;
}> = ({ label, value, subtext, icon, accentClass = 'text-[var(--sp-text)]' }) => (
  <div className="sp-card p-4 flex items-start justify-between gap-3">
    <div className="min-w-0">
      <p className="text-xs font-medium text-[var(--sp-text-muted)] truncate">{label}</p>
      <p className={`text-2xl font-bold font-display tabular-nums mt-1 ${accentClass}`}>{value}</p>
      {subtext && <p className="text-xs text-[var(--sp-text-muted)] mt-1 truncate">{subtext}</p>}
    </div>
    {icon && (
      <div className="h-9 w-9 rounded-lg bg-[var(--sp-surface-elevated)] border border-[var(--sp-border)] flex items-center justify-center shrink-0 text-[var(--sp-accent)]">
        {icon}
      </div>
    )}
  </div>
);

export const Tabs: React.FC<{
  tabs: Array<{ id: string; label: string; count?: number }>;
  activeId: string;
  onChange: (id: string) => void;
}> = ({ tabs, activeId, onChange }) => (
  <div
    role="tablist"
    className="inline-flex items-center gap-1 p-1 rounded-lg bg-[var(--sp-surface-elevated)] border border-[var(--sp-border)] overflow-x-auto max-w-full"
  >
    {tabs.map((t) => {
      const active = t.id === activeId;
      return (
        <button
          key={t.id}
          role="tab"
          aria-selected={active}
          type="button"
          onClick={() => onChange(t.id)}
          className={`px-3 py-1.5 text-xs font-semibold rounded-md whitespace-nowrap shrink-0 transition-colors ${
            active
              ? 'bg-[var(--sp-surface)] text-[var(--sp-text)] shadow-sm border border-[var(--sp-border)]'
              : 'text-[var(--sp-text-muted)] hover:text-[var(--sp-text)]'
          }`}
        >
          {t.label}
          {typeof t.count === 'number' && (
            <span className="ml-1.5 font-mono text-[11px] opacity-75">{t.count}</span>
          )}
        </button>
      );
    })}
  </div>
);

export const Modal: React.FC<{
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: React.ReactNode;
  maxWidthClass?: string;
}> = ({ open, onClose, title, description, children, maxWidthClass = 'max-w-lg' }) => {
  const panelRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const prevFocus = document.activeElement as HTMLElement | null;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseRef.current();
    };
    window.addEventListener('keydown', onKey);
    if (panelRef.current && !panelRef.current.contains(document.activeElement)) {
      panelRef.current.focus();
    }
    return () => {
      window.removeEventListener('keydown', onKey);
      prevFocus?.focus?.();
    };
  }, [open]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/55"
      role="dialog"
      aria-modal="true"
      aria-labelledby="sp-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        tabIndex={-1}
        className={`w-full ${maxWidthClass} sp-card p-6 shadow-xl outline-none max-h-[90vh] overflow-y-auto`}
      >
        <div className="flex items-start justify-between gap-4 mb-4">
          <div>
            <h2 id="sp-modal-title" className="text-lg font-bold font-display text-[var(--sp-text)]">
              {title}
            </h2>
            {description && (
              <p className="text-sm text-[var(--sp-text-muted)] mt-1">{description}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="p-1.5 rounded-lg text-[var(--sp-text-muted)] hover:text-[var(--sp-text)] hover:bg-[var(--sp-surface-elevated)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
};

export const ConfirmDialog: React.FC<{
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
  title: string;
  message: string;
  confirmLabel?: string;
  danger?: boolean;
  loading?: boolean;
}> = ({
  open,
  onClose,
  onConfirm,
  title,
  message,
  confirmLabel = 'Confirm',
  danger = false,
  loading = false,
}) => (
  <Modal open={open} onClose={onClose} title={title} maxWidthClass="max-w-md">
    <p className="text-sm text-[var(--sp-text-muted)] mb-6 leading-relaxed">{message}</p>
    <div className="flex items-center justify-end gap-3">
      <Button variant="secondary" onClick={onClose} disabled={loading}>
        Cancel
      </Button>
      <Button
        variant={danger ? 'danger' : 'primary'}
        onClick={onConfirm}
        loading={loading}
      >
        {confirmLabel}
      </Button>
    </div>
  </Modal>
);

export const Avatar: React.FC<{
  name: string;
  colour: string;
  avatarUrl?: string | null;
  size?: 'sm' | 'md' | 'lg';
}> = ({ name, colour, avatarUrl, size = 'md' }) => {
  const initials = name
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? '')
    .join('');

  const dims = {
    sm: 'h-8 w-8 text-xs',
    md: 'h-9 w-9 text-xs',
    lg: 'h-16 w-16 text-xl',
  }[size];

  if (avatarUrl) {
    return (
      <img
        src={avatarUrl}
        alt={name}
        className={`${dims} rounded-full object-cover border border-[var(--sp-border)] shrink-0`}
      />
    );
  }
  return (
    <div
      style={{ backgroundColor: colour }}
      className={`${dims} rounded-full text-white font-bold flex items-center justify-center shrink-0 select-none`}
    >
      {initials || 'SP'}
    </div>
  );
};

export const Skeleton: React.FC<{ className?: string }> = ({ className = 'h-4 w-full' }) => (
  <div
    className={`animate-pulse rounded-md bg-slate-200 dark:bg-slate-800 ${className}`}
    aria-hidden="true"
  />
);

export const EmptyState: React.FC<{
  icon: React.ReactNode;
  title: string;
  description: string;
  action?: React.ReactNode;
}> = ({ icon, title, description, action }) => (
  <div className="sp-card p-8 text-center flex flex-col items-center justify-center">
    <div className="h-12 w-12 rounded-xl bg-[var(--sp-surface-elevated)] border border-[var(--sp-border)] flex items-center justify-center text-[var(--sp-accent)] mb-3">
      {icon}
    </div>
    <h3 className="text-base font-bold font-display text-[var(--sp-text)]">{title}</h3>
    <p className="text-sm text-[var(--sp-text-muted)] max-w-sm mt-1 mb-4">{description}</p>
    {action}
  </div>
);

export const ErrorState: React.FC<{
  message: string;
  onRetry?: () => void;
}> = ({ message, onRetry }) => (
  <div
    role="alert"
    className="sp-card p-6 border-red-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
  >
    <div className="flex items-start gap-3">
      <AlertCircle className="h-5 w-5 text-red-500 shrink-0 mt-0.5" aria-hidden="true" />
      <div>
        <h3 className="text-sm font-bold text-[var(--sp-text)]">Unable to load data</h3>
        <p className="text-xs text-[var(--sp-text-muted)] mt-0.5">{message}</p>
      </div>
    </div>
    {onRetry && (
      <Button variant="secondary" size="sm" onClick={onRetry}>
        Retry
      </Button>
    )}
  </div>
);

export const ToastContainer: React.FC<{
  toasts: Array<{ id: string; type: 'success' | 'error' | 'info'; title: string; description?: string }>;
  onDismiss: (id: string) => void;
}> = ({ toasts, onDismiss }) => {
  if (toasts.length === 0) return null;
  return (
    <div
      aria-live="polite"
      className="fixed bottom-20 md:bottom-5 right-4 z-[60] flex flex-col gap-2 max-w-sm w-[calc(100vw-2rem)] pointer-events-none"
    >
      {toasts.map((t) => (
        <div
          key={t.id}
          className="pointer-events-auto sp-card p-3.5 shadow-lg flex items-start gap-3 border-[var(--sp-border)]"
        >
          {t.type === 'success' && (
            <CheckCircle2 className="h-4 w-4 text-emerald-500 shrink-0 mt-0.5" aria-hidden="true" />
          )}
          {t.type === 'error' && (
            <AlertCircle className="h-4 w-4 text-red-500 shrink-0 mt-0.5" aria-hidden="true" />
          )}
          {t.type === 'info' && (
            <Info className="h-4 w-4 text-[#168BFF] shrink-0 mt-0.5" aria-hidden="true" />
          )}
          <div className="flex-1 min-w-0">
            <p className="text-xs font-bold text-[var(--sp-text)]">{t.title}</p>
            {t.description && (
              <p className="text-xs text-[var(--sp-text-muted)] mt-0.5">{t.description}</p>
            )}
          </div>
          <button
            type="button"
            onClick={() => onDismiss(t.id)}
            aria-label="Dismiss notification"
            className="text-[var(--sp-text-muted)] hover:text-[var(--sp-text)]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
};
