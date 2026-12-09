import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Bell,
  Car,
  CheckCheck,
  Download,
  Heart,
  MapPin,
  Plus,
  Star,
  Trash2,
} from 'lucide-react';
import { useSmartParkStore } from '../../store/useSmartParkStore';
import { apiFetch } from '../../lib/api';
import {
  AuditEntry,
  Profile,
  QualityTier,
  ThemePreference,
  Vehicle,
  VehicleType,
  formatCampusDateTime,
  formatCampusTime,
} from '../../shared/parking';
import { VehicleTurntableCanvas } from '../../three/VehicleTurntableCanvas';
import {
  Avatar,
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  FormField,
  Input,
  Modal,
  PasswordInput,
  Select,
  StatusBadge,
  Toggle,
} from '../../components/ui/Primitives';

export const DriverVehiclesPage: React.FC = () => {
  const vehicles = useSmartParkStore((s) => s.vehicles);
  const fetchDriverData = useSmartParkStore((s) => s.fetchDriverData);
  const pushToast = useSmartParkStore((s) => s.pushToast);

  const [editing, setEditing] = useState<Vehicle | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [nickname, setNickname] = useState('');
  const [type, setType] = useState<VehicleType>('sedan');
  const [colour, setColour] = useState('#168BFF');
  const [plate, setPlate] = useState('');
  const [accessible, setAccessible] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [deleteId, setDeleteId] = useState<string | null>(null);

  useEffect(() => {
    fetchDriverData().catch(() => {});
  }, [fetchDriverData]);

  const openAdd = () => {
    setEditing(null);
    setNickname('');
    setType('sedan');
    setColour('#168BFF');
    setPlate('');
    setAccessible(false);
    setError(null);
    setModalOpen(true);
  };

  const openEdit = (v: Vehicle) => {
    setEditing(v);
    setNickname(v.nickname);
    setType(v.type);
    setColour(v.colour);
    setPlate(v.plate_number);
    setAccessible(v.accessibility_flag);
    setError(null);
    setModalOpen(true);
  };

  const saveVehicle = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (nickname.trim().length < 2) {
      setError('Enter a nickname of at least 2 characters.');
      return;
    }
    setBusy(true);
    try {
      const payload = {
        nickname: nickname.trim(),
        type,
        colour,
        plate_number: plate.trim().toUpperCase(),
        accessibility_flag: accessible,
      };
      if (editing) {
        await apiFetch(`/api/vehicles/${editing.id}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
        pushToast({ type: 'success', title: 'Vehicle updated' });
      } else {
        await apiFetch('/api/vehicles', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        pushToast({ type: 'success', title: 'Vehicle added' });
      }
      setModalOpen(false);
      await fetchDriverData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save vehicle.');
    } finally {
      setBusy(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleteId) return;
    setBusy(true);
    try {
      await apiFetch(`/api/vehicles/${deleteId}`, { method: 'DELETE' });
      pushToast({ type: 'success', title: 'Vehicle removed' });
      setDeleteId(null);
      await fetchDriverData();
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Cannot delete vehicle',
        description: err instanceof Error ? err.message : 'Try again.',
      });
      setDeleteId(null);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <p className="text-xs font-semibold text-[#168BFF]">My Vehicles</p>
          <h1 className="text-2xl sm:text-3xl font-extrabold font-display text-[var(--sp-text)] mt-1">
            Saved Vehicle Profiles ({vehicles.length}/3)
          </h1>
          <p className="text-xs text-[var(--sp-text-muted)] mt-1">
            User-entered details. Your selected vehicle determines compatible bays and 3D car appearance after attendant entry.
          </p>
        </div>
        <Button onClick={openAdd} disabled={vehicles.length >= 3}>
          <Plus className="h-4 w-4" />
          <span>Add vehicle</span>
        </Button>
      </div>

      {vehicles.length === 0 ? (
        <EmptyState
          icon={<Car className="h-5 w-5" />}
          title="No vehicles saved"
          description="Add up to 3 vehicles to filter compatible EV, motorbike, and accessible bays."
          action={<Button onClick={openAdd}>Add your first vehicle</Button>}
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          {vehicles.map((v) => (
            <Card key={v.id} className="space-y-4">
              <VehicleTurntableCanvas type={v.type} colour={v.colour} className="h-44 w-full" />
              <div>
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-base font-bold text-[var(--sp-text)] truncate">{v.nickname}</h2>
                  <span className="text-[11px] font-mono uppercase text-[#168BFF]">{v.type}</span>
                </div>
                <p className="text-xs font-mono text-[var(--sp-text-muted)] mt-1">
                  {v.plate_number || 'No plate entered'}
                  {v.accessibility_flag ? ' · Accessible bay access' : ''}
                </p>
              </div>
              <div className="flex items-center gap-2 pt-1">
                <Button size="sm" variant="secondary" className="flex-1" onClick={() => openEdit(v)}>
                  Edit
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-red-600 dark:text-red-400"
                  aria-label={`Delete ${v.nickname}`}
                  onClick={() => setDeleteId(v.id)}
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            </Card>
          ))}
        </div>
      )}

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? 'Edit vehicle' : 'Add vehicle'}
        description="Live 3D turntable preview updates with your chosen body style and paint."
      >
        <form onSubmit={saveVehicle} className="space-y-4">
          {error && (
            <div role="alert" className="rounded-lg border border-red-500/40 bg-red-500/10 p-3 text-xs text-red-600 dark:text-red-300">
              {error}
            </div>
          )}
          <VehicleTurntableCanvas type={type} colour={colour} className="h-40 w-full" />

          <FormField label="Nickname" htmlFor="veh-nick" required>
            <Input
              id="veh-nick"
              value={nickname}
              onChange={(e) => setNickname(e.target.value)}
              placeholder="e.g. Blue EV Hatch"
            />
          </FormField>

          <div className="grid grid-cols-2 gap-3">
            <FormField label="Vehicle type" htmlFor="veh-type">
              <Select
                id="veh-type"
                value={type}
                onChange={(e) => setType(e.target.value as VehicleType)}
              >
                <option value="hatchback">Hatchback</option>
                <option value="sedan">Sedan</option>
                <option value="suv">SUV</option>
                <option value="ev">Electric (EV)</option>
                <option value="motorbike">Motorbike</option>
              </Select>
            </FormField>
            <FormField label="Paint colour" htmlFor="veh-col">
              <div className="flex items-center gap-2">
                <input
                  id="veh-col"
                  type="color"
                  value={colour}
                  onChange={(e) => setColour(e.target.value)}
                  className="h-9 w-12 rounded border border-[var(--sp-border)] bg-transparent cursor-pointer"
                />
                <span className="font-mono text-xs text-[var(--sp-text-muted)]">{colour}</span>
              </div>
            </FormField>
          </div>

          <FormField label="License plate (optional)" htmlFor="veh-plate">
            <Input
              id="veh-plate"
              value={plate}
              onChange={(e) => setPlate(e.target.value)}
              placeholder="DL-01-EV-4821"
            />
          </FormField>

          <Toggle
            checked={accessible}
            onChange={setAccessible}
            label="Requires accessible bay"
            description="Allows booking wider accessible bays."
          />

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              Save vehicle
            </Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteId)}
        onClose={() => setDeleteId(null)}
        onConfirm={confirmDelete}
        title="Delete vehicle?"
        message="Vehicles attached to an upcoming or active reservation cannot be deleted."
        confirmLabel="Delete"
        danger
        loading={busy}
      />
    </div>
  );
};

export const DriverFavouritesPage: React.FC = () => {
  const favourites = useSmartParkStore((s) => s.favourites);
  const mapSlots = useSmartParkStore((s) => s.mapSlots);
  const zones = useSmartParkStore((s) => s.zones);
  const toggleFavourite = useSmartParkStore((s) => s.toggleFavourite);
  const flyToSlot = useSmartParkStore((s) => s.flyToSlot);
  const fetchMap = useSmartParkStore((s) => s.fetchMap);
  const fetchDriverData = useSmartParkStore((s) => s.fetchDriverData);
  const navigate = useNavigate();

  useEffect(() => {
    fetchMap().catch(() => {});
    fetchDriverData().catch(() => {});
  }, [fetchMap, fetchDriverData]);

  const favSlots = mapSlots.filter((m) =>
    favourites.some((f) => f.slot_id === m.slot.id),
  );
  const favZones = zones.filter((z) =>
    favourites.some((f) => f.zone_id === z.id),
  );

  return (
    <div className="space-y-6">
      <div>
        <p className="text-xs font-semibold text-[#168BFF]">Favourites</p>
        <h1 className="text-2xl sm:text-3xl font-extrabold font-display text-[var(--sp-text)] mt-1">
          Your Saved Bays & Zones
        </h1>
        <p className="text-xs text-[var(--sp-text-muted)] mt-1">
          Private to your account. Favourites highlight with gold markers on your 3D map and boost Smart Suggestions.
        </p>
      </div>

      {favSlots.length === 0 && favZones.length === 0 ? (
        <EmptyState
          icon={<Heart className="h-5 w-5" />}
          title="No favourites saved yet"
          description="Click the star icon on any bay or zone in Parking Overview."
          action={<Button onClick={() => navigate('/app')}>Explore 3D map</Button>}
        />
      ) : (
        <div className="space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {favSlots.map((m) => (
              <Card key={m.slot.id} className="space-y-3">
                <div className="flex items-start justify-between">
                  <div>
                    <p className="text-xs text-[var(--sp-text-muted)]">{m.zone.code}</p>
                    <h2 className="text-xl font-extrabold font-display text-[var(--sp-text)]">
                      Bay {m.slot.label}
                    </h2>
                  </div>
                  <button
                    type="button"
                    aria-label="Remove favourite"
                    aria-pressed="true"
                    onClick={() => toggleFavourite({ slot_id: m.slot.id })}
                    className="p-2 rounded-lg border border-[var(--sp-border)]"
                  >
                    <Star className="h-4 w-4 fill-amber-400 text-amber-400" />
                  </button>
                </div>
                <StatusBadge status={m.state} />
                <div className="flex gap-2 pt-1">
                  <Button
                    size="sm"
                    disabled={m.state !== 'available'}
                    onClick={() => navigate(`/app/reserve?slotId=${m.slot.id}`)}
                  >
                    Reserve your favourite
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      navigate('/app');
                      setTimeout(() => flyToSlot(m.slot.id), 100);
                    }}
                  >
                    Map
                  </Button>
                </div>
              </Card>
            ))}
          </div>

          {zones.length > 0 && (
            <Card className="space-y-3">
              <h2 className="text-sm font-bold text-[var(--sp-text)]">Preferred Zones</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                {zones.map((z) => {
                  const isFav = favZones.some((fz) => fz.id === z.id);
                  const freeCount = mapSlots.filter(
                    (m) => m.zone.id === z.id && m.state === 'available',
                  ).length;
                  return (
                    <div
                      key={z.id}
                      className="sp-surface-subtle rounded-lg p-3 flex items-center justify-between gap-2"
                    >
                      <div>
                        <p className="text-xs font-bold text-[var(--sp-text)]">{z.code}</p>
                        <p className="text-[11px] font-mono text-[var(--sp-text-muted)]">
                          {freeCount} free bays
                        </p>
                      </div>
                      <button
                        type="button"
                        aria-pressed={isFav}
                        aria-label={`Toggle favourite ${z.code}`}
                        onClick={() => toggleFavourite({ zone_id: z.id })}
                        className="p-1.5 rounded border border-[var(--sp-border)]"
                      >
                        <Star
                          className={`h-4 w-4 ${
                            isFav ? 'fill-amber-400 text-amber-400' : 'text-[var(--sp-text-muted)]'
                          }`}
                        />
                      </button>
                    </div>
                  );
                })}
              </div>
            </Card>
          )}
        </div>
      )}
    </div>
  );
};

export const DriverNotificationsPage: React.FC = () => {
  const notifications = useSmartParkStore((s) => s.notifications);
  const markRead = useSmartParkStore((s) => s.markNotificationRead);
  const markAllRead = useSmartParkStore((s) => s.markAllNotificationsRead);
  const flyToSlot = useSmartParkStore((s) => s.flyToSlot);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const navigate = useNavigate();

  const items = unreadOnly ? notifications.filter((n) => !n.read_at) : notifications;

  return (
    <div className="space-y-6 max-w-3xl">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <p className="text-xs font-semibold text-[#168BFF]">Notifications</p>
          <h1 className="text-2xl sm:text-3xl font-extrabold font-display text-[var(--sp-text)] mt-1">
            In-App Reminders
          </h1>
          <p className="text-xs text-[var(--sp-text-muted)] mt-1">
            Reminders appear inside SmartPark while you are using it. No SMS or push notifications are sent.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant={unreadOnly ? 'primary' : 'secondary'}
            onClick={() => setUnreadOnly((u) => !u)}
          >
            {unreadOnly ? 'Showing unread' : 'Unread only'}
          </Button>
          <Button size="sm" variant="secondary" onClick={() => markAllRead()}>
            <CheckCheck className="h-3.5 w-3.5" />
            <span>Mark all read</span>
          </Button>
        </div>
      </div>

      {items.length === 0 ? (
        <EmptyState
          icon={<Bell className="h-5 w-5" />}
          title="You’re all caught up"
          description="Upcoming booking alerts, end-of-stay reminders, and gate confirmations appear here."
        />
      ) : (
        <div className="space-y-2.5">
          {items.map((n) => (
            <Card
              key={n.id}
              className={`p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                n.read_at ? 'opacity-80' : 'border-[#168BFF]/40'
              }`}
            >
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-sm font-bold text-[var(--sp-text)]">{n.title}</span>
                  <span className="font-mono text-[11px] text-[var(--sp-text-muted)]">
                    {formatCampusTime(n.created_at)}
                  </span>
                </div>
                <p className="text-xs text-[var(--sp-text-muted)] mt-1">{n.message}</p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {n.slot_id && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      navigate('/app');
                      setTimeout(() => flyToSlot(n.slot_id!), 100);
                    }}
                  >
                    <MapPin className="h-3.5 w-3.5" />
                    <span>Show on map</span>
                  </Button>
                )}
                {!n.read_at && (
                  <Button size="sm" variant="ghost" onClick={() => markRead(n.id)}>
                    Mark read
                  </Button>
                )}
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
};

export const DriverProfilePage: React.FC = () => {
  const user = useSmartParkStore((s) => s.user);
  const setUser = useSmartParkStore((s) => s.setUser);
  const setThemeMode = useSmartParkStore((s) => s.setThemeMode);
  const setQualityTier = useSmartParkStore((s) => s.setQualityTier);
  const vehicles = useSmartParkStore((s) => s.vehicles);
  const favourites = useSmartParkStore((s) => s.favourites);
  const reservations = useSmartParkStore((s) => s.reservations);
  const logout = useSmartParkStore((s) => s.logout);
  const pushToast = useSmartParkStore((s) => s.pushToast);
  const navigate = useNavigate();

  const [displayName, setDisplayName] = useState(user?.display_name ?? '');
  const [campusId, setCampusId] = useState(user?.campus_id ?? '');
  const [department, setDepartment] = useState(user?.department ?? '');
  const [phone, setPhone] = useState(user?.phone ?? '');
  const [email, setEmail] = useState(user?.email ?? '');
  const [emailPassword, setEmailPassword] = useState('');
  const [saving, setSaving] = useState(false);

  const [curPass, setCurPass] = useState('');
  const [newPass, setNewPass] = useState('');
  const [confPass, setConfPass] = useState('');

  const [auditList, setAuditList] = useState<AuditEntry[]>([]);
  const [deleteModal, setDeleteModal] = useState(false);
  const [deleteTyped, setDeleteTyped] = useState('');

  useEffect(() => {
    apiFetch<{ audit: AuditEntry[] }>('/api/audit/mine')
      .then((d) => setAuditList(d.audit))
      .catch(() => {});
  }, []);

  if (!user) return null;

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await apiFetch<{ user: Profile }>('/api/profile', {
        method: 'PATCH',
        body: JSON.stringify({
          display_name: displayName,
          campus_id: campusId,
          department,
          phone,
          email,
          currentPassword: email !== user.email ? emailPassword : undefined,
        }),
      });
      setUser(res.user);
      setEmailPassword('');
      pushToast({ type: 'success', title: 'Profile saved' });
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Save failed',
        description: err instanceof Error ? err.message : 'Check inputs.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleAvatarUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 240_000) {
      pushToast({ type: 'error', title: 'Image too large', description: 'Use an image under 240 KB.' });
      return;
    }
    const reader = new FileReader();
    reader.onload = async () => {
      const dataUrl = String(reader.result);
      try {
        const res = await apiFetch<{ user: Profile }>('/api/profile', {
          method: 'PATCH',
          body: JSON.stringify({ avatar_url: dataUrl }),
        });
        setUser(res.user);
        pushToast({ type: 'success', title: 'Avatar updated' });
      } catch (err) {
        pushToast({ type: 'error', title: 'Upload failed', description: String(err) });
      }
    };
    reader.readAsDataURL(file);
  };

  const handlePasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPass !== confPass) {
      pushToast({ type: 'error', title: 'Passwords do not match' });
      return;
    }
    try {
      await apiFetch('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword: curPass, newPassword: newPass }),
      });
      setCurPass('');
      setNewPass('');
      setConfPass('');
      pushToast({ type: 'success', title: 'Password updated' });
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Password change failed',
        description: err instanceof Error ? err.message : 'Check current password.',
      });
    }
  };

  const updatePref = async (patch: Partial<Profile['preferences']>) => {
    try {
      const res = await apiFetch<{ user: Profile }>('/api/profile', {
        method: 'PATCH',
        body: JSON.stringify({ preferences: patch }),
      });
      setUser(res.user);
      if (patch.theme) setThemeMode(patch.theme);
      if (patch.quality) setQualityTier(patch.quality);
      pushToast({ type: 'success', title: 'Preferences saved' });
    } catch {
      // ignore
    }
  };

  const exportData = async () => {
    const data = await apiFetch<Record<string, unknown>>('/api/profile/export');
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `smartpark-my-data-${user.id}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDeleteAccount = async () => {
    try {
      await apiFetch('/api/profile', {
        method: 'DELETE',
        body: JSON.stringify({ confirmText: deleteTyped }),
      });
      await logout('signed_out');
      navigate('/logout', { replace: true });
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Delete failed',
        description: err instanceof Error ? err.message : 'Type DELETE to confirm.',
      });
    }
  };

  return (
    <div className="space-y-6 max-w-4xl">
      {/* Header Card */}
      <Card className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <Avatar
            name={user.display_name}
            colour={user.avatar_colour}
            avatarUrl={user.avatar_url}
            size="lg"
          />
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl font-extrabold font-display text-[var(--sp-text)]">
                {user.display_name}
              </h1>
              <span className="text-xs font-semibold text-[#168BFF]">Driver</span>
            </div>
            <p className="text-xs text-[var(--sp-text-muted)]">{user.email}</p>
            <p className="text-[11px] text-[var(--sp-text-muted)] mt-0.5">
              Member since {formatCampusDateTime(user.created_at)}
            </p>
          </div>
        </div>
        <label className="cursor-pointer">
          <span className="inline-flex items-center px-3 py-1.5 rounded-lg border border-[var(--sp-border)] text-xs font-semibold hover:bg-[var(--sp-surface-elevated)]">
            Upload avatar (≤240KB)
          </span>
          <input type="file" accept="image/*" className="sr-only" onChange={handleAvatarUpload} />
        </label>
      </Card>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card>
          <h2 className="text-base font-bold text-[var(--sp-text)] mb-4">Personal Details</h2>
          <form onSubmit={handleSaveProfile} className="space-y-3">
            <FormField label="Full name" htmlFor="prof-name" required>
              <Input id="prof-name" value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
            </FormField>
            <div className="grid grid-cols-2 gap-3">
              <FormField label="Campus ID" htmlFor="prof-cid">
                <Input id="prof-cid" value={campusId} onChange={(e) => setCampusId(e.target.value)} />
              </FormField>
              <FormField label="Phone" htmlFor="prof-phone">
                <Input id="prof-phone" value={phone} onChange={(e) => setPhone(e.target.value)} />
              </FormField>
            </div>
            <FormField label="Department / Programme" htmlFor="prof-dept">
              <Input id="prof-dept" value={department} onChange={(e) => setDepartment(e.target.value)} />
            </FormField>
            <FormField label="Email" htmlFor="prof-email">
              <Input id="prof-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
            </FormField>
            {email !== user.email && (
              <FormField label="Confirm current password to change email" htmlFor="prof-epass" required>
                <PasswordInput
                  id="prof-epass"
                  value={emailPassword}
                  onChange={(e) => setEmailPassword(e.target.value)}
                />
              </FormField>
            )}
            <Button type="submit" loading={saving}>Save personal details</Button>
          </form>
        </Card>

        <Card className="space-y-4">
          <h2 className="text-base font-bold text-[var(--sp-text)]">Security & Session</h2>
          <form onSubmit={handlePasswordChange} className="space-y-3">
            <FormField label="Current password" htmlFor="sec-cur">
              <PasswordInput id="sec-cur" value={curPass} onChange={(e) => setCurPass(e.target.value)} />
            </FormField>
            <FormField label="New password" htmlFor="sec-new">
              <PasswordInput id="sec-new" value={newPass} onChange={(e) => setNewPass(e.target.value)} />
            </FormField>
            <FormField label="Confirm new password" htmlFor="sec-conf">
              <PasswordInput id="sec-conf" value={confPass} onChange={(e) => setConfPass(e.target.value)} />
            </FormField>
            <Button type="submit" variant="secondary">Change password</Button>
          </form>

          <div className="pt-3 border-t border-[var(--sp-border)] flex items-center justify-between gap-2 text-xs">
            <span className="text-[var(--sp-text-muted)]">
              Last sign-in: {user.last_sign_in_at ? formatCampusDateTime(user.last_sign_in_at) : 'Now'}
            </span>
            <Button
              size="sm"
              variant="secondary"
              onClick={async () => {
                await apiFetch('/api/auth/sign-out-all', { method: 'POST' });
                await logout('signed_out');
                navigate('/logout', { replace: true });
              }}
            >
              Sign out all devices (Demo)
            </Button>
          </div>
        </Card>
      </div>

      {/* Parking & Appearance Preferences */}
      <Card className="space-y-4">
        <h2 className="text-base font-bold text-[var(--sp-text)]">Appearance & Preferences</h2>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <FormField label="Theme" htmlFor="pref-theme">
            <Select
              id="pref-theme"
              value={user.preferences.theme}
              onChange={(e) => updatePref({ theme: e.target.value as ThemePreference })}
            >
              <option value="system">System default</option>
              <option value="dark">Dark (night lot)</option>
              <option value="light">Light (daylight lot)</option>
            </Select>
          </FormField>
          <FormField label="3D Quality Tier" htmlFor="pref-qual">
            <Select
              id="pref-qual"
              value={user.preferences.quality}
              onChange={(e) => updatePref({ quality: e.target.value as QualityTier })}
            >
              <option value="high">High</option>
              <option value="medium">Medium</option>
              <option value="low">Low (battery saver)</option>
            </Select>
          </FormField>
          <FormField label="Text size" htmlFor="pref-text">
            <Select
              id="pref-text"
              value={user.preferences.text_scale}
              onChange={(e) => updatePref({ text_scale: e.target.value as 'normal' | 'large' })}
            >
              <option value="normal">Standard</option>
              <option value="large">Large</option>
            </Select>
          </FormField>
        </div>

        <Toggle
          checked={user.preferences.ripple_cursor}
          onChange={(v) => updatePref({ ripple_cursor: v })}
          label="Water-ripple cursor"
          description="Desktop fine-pointer ripple overlay (never hides native cursor)."
        />
        <Toggle
          checked={user.preferences.mute_reminders}
          onChange={(v) => updatePref({ mute_reminders: v })}
          label="Mute in-app reminders"
          description="In-app only — no SMS or push notifications are sent."
        />
      </Card>

      {/* My Data + Activity */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card className="space-y-3">
          <h2 className="text-base font-bold text-[var(--sp-text)]">My Stored Data</h2>
          <p className="text-xs text-[var(--sp-text-muted)]">
            {vehicles.length} vehicles · {favourites.length} favourites · {reservations.length} reservations
          </p>
          <div className="flex flex-wrap gap-2 pt-2">
            <Button size="sm" variant="secondary" onClick={exportData}>
              <Download className="h-3.5 w-3.5" />
              <span>Export my data (JSON)</span>
            </Button>
            <Button size="sm" variant="danger" onClick={() => setDeleteModal(true)}>
              Delete account
            </Button>
          </div>
        </Card>

        <Card className="space-y-3">
          <h2 className="text-base font-bold text-[var(--sp-text)]">Recent Account Activity</h2>
          <div className="max-h-40 overflow-y-auto space-y-2 text-xs">
            {auditList.slice(0, 6).map((a) => (
              <div key={a.id} className="flex items-center justify-between gap-2">
                <span className="text-[var(--sp-text)]">
                  {a.action.replace(/_/g, ' ')} ({a.reservation_id})
                </span>
                <span className="font-mono text-[var(--sp-text-muted)]">
                  {formatCampusDateTime(a.created_at)}
                </span>
              </div>
            ))}
          </div>
        </Card>
      </div>

      <Modal
        open={deleteModal}
        onClose={() => setDeleteModal(false)}
        title="Delete demo driver account?"
        description="Removes your vehicles, favourites, and notifications, and anonymises historical reservation records."
        maxWidthClass="max-w-md"
      >
        <div className="space-y-4">
          <FormField label="Type DELETE to confirm" htmlFor="del-confirm">
            <Input
              id="del-confirm"
              value={deleteTyped}
              onChange={(e) => setDeleteTyped(e.target.value)}
              placeholder="DELETE"
            />
          </FormField>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setDeleteModal(false)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              disabled={deleteTyped !== 'DELETE'}
              onClick={handleDeleteAccount}
            >
              Delete account
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
};

export const DriverSettingsPage: React.FC = () => {
  const user = useSmartParkStore((s) => s.user);
  const setUser = useSmartParkStore((s) => s.setUser);
  const setThemeMode = useSmartParkStore((s) => s.setThemeMode);
  const setQualityTier = useSmartParkStore((s) => s.setQualityTier);
  const pushToast = useSmartParkStore((s) => s.pushToast);

  if (!user) return null;

  const updatePref = async (patch: Partial<Profile['preferences']>) => {
    try {
      const res = await apiFetch<{ user: Profile }>('/api/profile', {
        method: 'PATCH',
        body: JSON.stringify({ preferences: patch }),
      });
      setUser(res.user);
      if (patch.theme) setThemeMode(patch.theme);
      if (patch.quality) setQualityTier(patch.quality);
      pushToast({ type: 'success', title: 'Settings updated' });
    } catch {
      // ignore
    }
  };

  return (
    <div className="max-w-2xl space-y-6">
      <div>
        <p className="text-xs font-semibold text-[#168BFF]">Settings</p>
        <h1 className="text-2xl font-extrabold font-display text-[var(--sp-text)] mt-1">
          Driver Preferences & Shortcuts
        </h1>
      </div>

      <Card className="space-y-4">
        <Toggle
          checked={user.preferences.ripple_cursor}
          onChange={(v) => updatePref({ ripple_cursor: v })}
          label="Water-ripple cursor"
          description="Smooth canvas ripple effect on desktop."
        />
        <Toggle
          checked={user.preferences.toast_alerts}
          onChange={(v) => updatePref({ toast_alerts: v })}
          label="In-app reminder toasts"
          description="Show toast alerts when a reminder triggers."
        />
        <Toggle
          checked={user.preferences.reduce_motion_override}
          onChange={(v) => updatePref({ reduce_motion_override: v })}
          label="Reduce motion"
          description="Minimises camera transitions and decorative animations."
        />
        <FormField label="Theme mode" htmlFor="set-theme">
          <Select
            id="set-theme"
            value={user.preferences.theme}
            onChange={(e) => updatePref({ theme: e.target.value as ThemePreference })}
          >
            <option value="system">System</option>
            <option value="dark">Dark</option>
            <option value="light">Light</option>
          </Select>
        </FormField>
        <FormField label="3D Graphics Quality" htmlFor="set-qual">
          <Select
            id="set-qual"
            value={user.preferences.quality}
            onChange={(e) => updatePref({ quality: e.target.value as QualityTier })}
          >
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
          </Select>
        </FormField>
      </Card>

      <Card className="space-y-2">
        <h2 className="text-sm font-bold text-[var(--sp-text)]">3D Map Keyboard Shortcuts</h2>
        <div className="grid grid-cols-2 gap-2 text-xs text-[var(--sp-text-muted)] font-mono">
          <span>Arrow keys: Pan map</span>
          <span>+ / - : Zoom in / out</span>
          <span>Q / E : Rotate camera</span>
          <span>R : Reset camera view</span>
        </div>
      </Card>
    </div>
  );
};
