import React, { useState } from 'react';
import { MessageSquare, Send, X } from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { useSmartParkStore } from '../../store/useSmartParkStore';
import { Button, Input } from '../ui/Primitives';

interface ChatItem {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  mode?: 'gemini' | 'mock';
}

export const ParkingAssistant: React.FC = () => {
  const user = useSmartParkStore((s) => s.user);
  const zones = useSmartParkStore((s) => s.zones);
  const mapSlots = useSmartParkStore((s) => s.mapSlots);
  const mapStats = useSmartParkStore((s) => s.mapStats);
  const flyToZone = useSmartParkStore((s) => s.flyToZone);
  const flyToSlot = useSmartParkStore((s) => s.flyToSlot);

  const [open, setOpen] = useState(false);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [modeLabel, setModeLabel] = useState<'gemini' | 'mock' | null>(null);
  const [messages, setMessages] = useState<ChatItem[]>([
    {
      id: 'init',
      role: 'assistant',
      text: 'Ask about free bays by zone, EV availability, or where your recorded vehicle is parked.',
    },
  ]);

  if (!user) return null;

  const sendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = input.trim();
    if (!q || loading) return;
    setInput('');
    setMessages((prev) => [...prev, { id: `u-${Date.now()}`, role: 'user', text: q }]);
    setLoading(true);
    try {
      const res = await apiFetch<{
        mode: 'gemini' | 'mock';
        reply: string;
        flyToZoneId?: string | null;
        flyToSlotId?: string | null;
      }>('/api/assistant', {
        method: 'POST',
        body: JSON.stringify({
          message: q,
          firebaseContext: {
            role: user.role,
            display_name: user.display_name,
            stats: mapStats,
            zones: zones.map((z) => {
              const zSlots = mapSlots.filter((m) => m.zone.id === z.id);
              const free = zSlots.filter((m) => m.state === 'available');
              return {
                id: z.id,
                code: z.code,
                label: z.label,
                total: zSlots.length,
                freeCount: free.length,
                sampleFreeLabels: free.slice(0, 4).map((s) => s.slot.label),
              };
            }),
            evFreeLabels: mapSlots
              .filter((m) => m.slot.type === 'ev' && m.state === 'available')
              .slice(0, 4)
              .map((m) => m.slot.label),
            mySlots: mapSlots
              .filter((m) => m.is_mine)
              .map((m) => ({
                slotId: m.slot.id,
                slotLabel: m.slot.label,
                zoneCode: m.zone.code,
                state: m.state,
                reservation: m.reservation_summary,
              })),
            overstaysCount: mapSlots.filter((m) => m.is_overstay).length,
          },
        }),
      });
      setModeLabel(res.mode);
      setMessages((prev) => [
        ...prev,
        { id: `a-${Date.now()}`, role: 'assistant', text: res.reply, mode: res.mode },
      ]);
      if (res.flyToSlotId) flyToSlot(res.flyToSlotId);
      else if (res.flyToZoneId) flyToZone(res.flyToZoneId);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: `e-${Date.now()}`,
          role: 'assistant',
          text: err instanceof Error ? err.message : 'Unable to reach assistant.',
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-label="Open Parking Assistant"
        className="fixed bottom-20 md:bottom-5 left-4 z-40 inline-flex items-center gap-2 rounded-full border border-[var(--sp-border)] bg-[var(--sp-surface)] px-3.5 py-2.5 text-xs font-semibold text-[var(--sp-text)] shadow-lg hover:bg-[var(--sp-surface-elevated)] transition-colors"
      >
        <MessageSquare className="h-4 w-4 text-[#168BFF]" />
        <span className="hidden sm:inline">Parking Assistant</span>
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Parking Assistant"
          className="fixed bottom-32 md:bottom-16 left-4 z-50 w-[calc(100vw-2rem)] sm:w-96 sp-card shadow-2xl overflow-hidden flex flex-col max-h-[65vh]"
        >
          <div className="px-4 py-3 border-b border-[var(--sp-border)] flex items-center justify-between gap-2 bg-[var(--sp-surface-elevated)]">
            <div>
              <h3 className="text-sm font-bold text-[var(--sp-text)]">Parking Assistant</h3>
              <p className="text-[11px] text-[var(--sp-text-muted)]">
                {modeLabel === 'gemini'
                  ? 'Gemini API (grounded in live records)'
                  : modeLabel === 'mock'
                    ? 'Mock assistant (not AI · data-backed)'
                    : 'Grounded in reservation & attendant records'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Close assistant"
              className="p-1 text-[var(--sp-text-muted)] hover:text-[var(--sp-text)]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="p-3.5 space-y-2.5 overflow-y-auto flex-1">
            {messages.map((m) => (
              <div
                key={m.id}
                className={`rounded-lg px-3 py-2 text-xs leading-relaxed ${
                  m.role === 'user'
                    ? 'ml-8 bg-[#168BFF] text-white'
                    : 'mr-8 bg-[var(--sp-surface-elevated)] text-[var(--sp-text)] border border-[var(--sp-border)]'
                }`}
              >
                {m.text}
              </div>
            ))}
          </div>

          <form
            onSubmit={sendMessage}
            className="p-3 border-t border-[var(--sp-border)] flex items-center gap-2"
          >
            <Input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask about Zone B or my car..."
              className="text-xs"
            />
            <Button type="submit" size="sm" loading={loading} aria-label="Send message">
              <Send className="h-3.5 w-3.5" />
            </Button>
          </form>
        </div>
      )}
    </>
  );
};
