'use client';

import * as ToastPrimitive from '@radix-ui/react-toast';
import { X } from 'lucide-react';
import type { ReactNode } from 'react';
import { createContext, useCallback, useContext, useMemo, useState } from 'react';
import { cn } from '@/lib/cn.ts';
import { HOTKEY_PRIORITY, ownsKeyboardLayer, useHotkey } from '@/lib/keyboard/index.ts';
import { Button } from './button.tsx';

export const MAX_TOASTS = 3;

export type ToastTone = 'neutral' | 'success' | 'danger';

export interface ToastAction {
  readonly label: string;
  readonly onSelect: () => void;
}

export interface ToastButton extends ToastAction {
  readonly id: string;
  readonly hotkey: string;
  readonly primary?: boolean;
}

export interface ToastOptions {
  readonly title: string;
  readonly icon?: ReactNode;
  readonly description?: ReactNode;
  readonly tone?: ToastTone;
  readonly durationMs?: number;
  readonly action?: ToastAction;
  readonly buttons?: readonly ToastButton[];
}

interface ToastRecord extends ToastOptions {
  readonly id: string;
}

interface ToastApi {
  readonly toast: (options: ToastOptions) => void;
  readonly dismiss: (id: string) => void;
}

const ToastContext = createContext<ToastApi | null>(null);

export function useToast(): ToastApi {
  const api = useContext(ToastContext);
  if (api === null) throw new Error('useToast must be used inside ToastProvider');
  return api;
}

const TONE_CLASS: Record<ToastTone, string> = {
  neutral: 'text-text',
  success: 'text-success',
  danger: 'text-danger',
};

function ToastButtonHotkey({
  button,
  onDone,
}: {
  readonly button: ToastButton;
  readonly onDone: () => void;
}) {
  useHotkey(
    button.hotkey,
    (event) => {
      if (ownsKeyboardLayer(event.target)) return;
      event.preventDefault();
      button.onSelect();
      onDone();
    },
    {
      label: button.label,
      priority: HOTKEY_PRIORITY.layer,
      advertised: false,
      preventDefault: false,
    },
  );
  return (
    <span className="opacity-60" aria-hidden="true">
      {button.hotkey}
    </span>
  );
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<readonly ToastRecord[]>([]);

  const dismiss = useCallback((id: string) => {
    setItems((current) => current.filter((item) => item.id !== id));
  }, []);

  const toast = useCallback((options: ToastOptions) => {
    const record: ToastRecord = { ...options, id: crypto.randomUUID() };
    setItems((current) => [...current, record].slice(-MAX_TOASTS));
  }, []);

  const hotkeyOwnerId = items.findLast((item) => item.buttons !== undefined)?.id;

  const api = useMemo<ToastApi>(() => ({ toast, dismiss }), [toast, dismiss]);

  return (
    <ToastContext.Provider value={api}>
      <ToastPrimitive.Provider swipeDirection="left" duration={5000}>
        {children}
        {items.map((item) => (
          <ToastPrimitive.Root
            key={item.id}
            duration={item.durationMs ?? 5000}
            onOpenChange={(open) => {
              if (!open) dismiss(item.id);
            }}
            className={cn(
              'flex w-80 max-w-[calc(100vw-2rem)] flex-wrap items-start gap-3 rounded-lg border border-border bg-surface p-3 shadow-pop',
              'data-[state=closed]:animate-toast-out data-[state=open]:animate-toast-in',
              'data-[swipe=end]:animate-toast-out',
            )}
          >
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <ToastPrimitive.Title
                className={cn(
                  'flex items-center gap-1.5 font-medium text-dense',
                  TONE_CLASS[item.tone ?? 'neutral'],
                )}
              >
                {item.icon}
                {item.title}
              </ToastPrimitive.Title>
              {item.description ? (
                <ToastPrimitive.Description className="text-muted text-xs">
                  {item.description}
                </ToastPrimitive.Description>
              ) : null}
            </div>
            {item.action === undefined ? null : (
              <ToastPrimitive.Action
                altText={item.action.label}
                data-testid="toast-action"
                onClick={item.action.onSelect}
                className="shrink-0 rounded-sm px-1.5 py-0.5 font-medium text-accent text-dense transition-colors duration-[var(--duration-fast)] hover:bg-accent-soft motion-reduce:transition-none"
              >
                {item.action.label}
              </ToastPrimitive.Action>
            )}
            <ToastPrimitive.Close
              aria-label="Dismiss"
              className="rounded-sm p-0.5 text-faint transition-colors duration-[var(--duration-fast)] hover:bg-surface-2 hover:text-text"
            >
              <X className="size-3.5" aria-hidden="true" />
            </ToastPrimitive.Close>
            {item.buttons === undefined ? null : (
              <div className="flex w-full justify-end gap-2">
                {item.buttons.map((button) => (
                  <ToastPrimitive.Action key={button.id} altText={button.label} asChild>
                    <Button
                      size="sm"
                      variant={button.primary === true ? 'primary' : 'secondary'}
                      data-testid={`toast-button-${button.id}`}
                      onClick={button.onSelect}
                    >
                      {button.label}
                      {item.id === hotkeyOwnerId ? (
                        <ToastButtonHotkey button={button} onDone={() => dismiss(item.id)} />
                      ) : null}
                    </Button>
                  </ToastPrimitive.Action>
                ))}
              </div>
            )}
          </ToastPrimitive.Root>
        ))}
        <ToastPrimitive.Viewport className="fixed bottom-0 left-0 z-100 flex w-max max-w-full flex-col-reverse gap-2 p-4 outline-none" />
      </ToastPrimitive.Provider>
    </ToastContext.Provider>
  );
}
