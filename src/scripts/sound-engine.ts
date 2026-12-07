/**
 * Zero-asset procedural Web Audio soundscape & UI cues.
 * Strictly lazy-initialized only after explicit user consent.
 */

const STORAGE_KEY = 'anik-portfolio-sound';

type Cue = 'hover' | 'works' | 'mission' | 'service' | 'click';

class SoundEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private droneGain: GainNode | null = null;
  private enabled = false;
  private lastHoverAt = 0;
  private readonly toggles = new Set<HTMLButtonElement>();

  constructor() {
    document.querySelectorAll<HTMLButtonElement>('[data-sound-toggle]').forEach((btn) => {
      this.toggles.add(btn);
      btn.addEventListener('click', () => this.toggle());
    });

    const saved = this.readSaved();
    this.syncToggleButtons();

    // Resume smoothly on first interaction only if user explicitly enabled sound earlier.
    if (saved === 'on') {
      const resumeOnce = () => {
        if (this.readSaved() === 'on' && !this.enabled) this.enable(false);
      };
      window.addEventListener('pointerdown', resumeOnce, { once: true, passive: true });
      window.addEventListener('keydown', resumeOnce, { once: true, passive: true });
    }

    this.initConsentBar(saved);

    // Subtle tactile ticks on navigation hover and primary CTA clicks.
    document.addEventListener(
      'pointerenter',
      (event) => {
        if (!this.enabled) return;
        const target = event.target as HTMLElement | null;
        if (!target?.closest?.('header a, .site-footer a, .service-dim-hit, .service-spotlight-link, .curve-nav-button')) return;
        const now = performance.now();
        if (now - this.lastHoverAt < 90) return;
        this.lastHoverAt = now;
        this.play('hover');
      },
      true,
    );

    // Listen to homepage section transition events emitted by home-state.ts.
    window.addEventListener('portfolio:section-change', ((event: CustomEvent<{ section?: string }>) => {
      if (!this.enabled) return;
      const section = event.detail?.section;
      if (section === 'works') this.play('works');
      else if (section === 'about') this.play('mission');
      else if (section === 'services') this.play('service');
    }) as EventListener);

    document.addEventListener('visibilitychange', () => {
      if (!this.ctx || !this.master) return;
      const now = this.ctx.currentTime;
      const target = document.hidden || !this.enabled ? 0 : 0.28;
      this.master.gain.setTargetAtTime(target, now, 0.18);
    });
  }

  private readSaved(): 'on' | 'off' | null {
    try {
      const v = sessionStorage.getItem(STORAGE_KEY);
      return v === 'on' || v === 'off' ? v : null;
    } catch {
      return null;
    }
  }

  private writeSaved(value: 'on' | 'off') {
    try {
      sessionStorage.setItem(STORAGE_KEY, value);
    } catch {
      // Ignore private-mode storage errors.
    }
  }

  private initConsentBar(saved: 'on' | 'off' | null) {
    const bar = document.querySelector<HTMLElement>('[data-sound-intro]');
    const hint = document.querySelector<HTMLElement>('[data-sound-hint]');
    if (!bar) return;
    if (saved !== null) {
      bar.hidden = true;
      return;
    }
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      bar.hidden = true;
      return;
    }

    const showHint = (message: string) => {
      if (!hint) return;
      hint.textContent = message;
      hint.hidden = false;
      hint.dataset.visible = 'true';
      window.setTimeout(() => {
        hint.dataset.visible = 'false';
        window.setTimeout(() => {
          hint.hidden = true;
        }, 350);
      }, 3200);
    };

    const syncBarOffset = (open: boolean) => {
      const rootEl = document.documentElement;
      if (open) {
        const height = Math.ceil(bar.getBoundingClientRect().height);
        rootEl.style.setProperty('--sound-bar-offset', `${Math.max(height, 72)}px`);
        rootEl.dataset.soundPrompt = 'open';
      } else {
        rootEl.style.removeProperty('--sound-bar-offset');
        delete rootEl.dataset.soundPrompt;
      }
    };

    const dismiss = (turnOn: boolean) => {
      bar.dataset.visible = 'false';
      syncBarOffset(false);
      window.setTimeout(() => {
        bar.hidden = true;
      }, 280);
      if (turnOn) {
        this.enable(true);
        showHint('সাউন্ড চালু হয়েছে। উপরের বার থেকে বন্ধ করতে পারবেন।');
      } else {
        this.writeSaved('off');
        showHint('সাউন্ড বন্ধ আছে। উপরের বার থেকে চালু করতে পারবেন।');
      }
    };

    window.addEventListener(
      'resize',
      () => {
        if (!bar.hidden && bar.dataset.visible === 'true') syncBarOffset(true);
      },
      { passive: true },
    );

    bar.querySelector<HTMLButtonElement>('[data-sound-accept]')?.addEventListener('click', () => dismiss(true));
    bar.querySelector<HTMLButtonElement>('[data-sound-decline]')?.addEventListener('click', () => dismiss(false));

    // Reveal shortly after first paint / loading intro settles so it never crowds initial LCP.
    window.setTimeout(() => {
      if (this.readSaved() !== null) return;
      bar.hidden = false;
      requestAnimationFrame(() => {
        bar.dataset.visible = 'true';
        syncBarOffset(true);
      });
    }, 1600);
  }

  private ensureContext() {
    if (this.ctx) return;
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const master = ctx.createGain();
    master.gain.value = 0;
    master.connect(ctx.destination);

    // Subtle warm ambient pad (low-passed detuned sine/triangle triad in Cmaj9).
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 340;
    filter.Q.value = 0.7;

    const droneGain = ctx.createGain();
    droneGain.gain.value = 0.22;
    filter.connect(droneGain);
    droneGain.connect(master);

    const freqs = [65.41, 130.81, 164.81, 196.0, 293.66];
    const gains = [0.35, 0.24, 0.14, 0.16, 0.08];
    freqs.forEach((f, idx) => {
      const osc = ctx.createOscillator();
      const oscGain = ctx.createGain();
      osc.type = idx === 0 ? 'sine' : 'triangle';
      osc.frequency.value = f;
      osc.detune.value = (idx - 2) * 3.2;
      oscGain.gain.value = gains[idx] ?? 0.1;
      osc.connect(oscGain);
      oscGain.connect(filter);
      osc.start();
    });

    // Gentle LFO breathing on the pad filter cutoff.
    const lfo = ctx.createOscillator();
    const lfoGain = ctx.createGain();
    lfo.type = 'sine';
    lfo.frequency.value = 0.09;
    lfoGain.gain.value = 95;
    lfo.connect(lfoGain);
    lfoGain.connect(filter.frequency);
    lfo.start();

    this.ctx = ctx;
    this.master = master;
    this.droneGain = droneGain;
  }

  private syncToggleButtons() {
    this.toggles.forEach((btn) => {
      btn.dataset.muted = this.enabled ? 'false' : 'true';
      btn.setAttribute('aria-pressed', this.enabled ? 'true' : 'false');
      btn.setAttribute('aria-label', this.enabled ? 'সাউন্ড বন্ধ করুন' : 'সাউন্ড চালু করুন');
    });
  }

  enable(playFeedback = true) {
    this.ensureContext();
    if (!this.ctx || !this.master) return;
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => undefined);
    }
    this.enabled = true;
    this.writeSaved('on');
    const now = this.ctx.currentTime;
    this.master.gain.cancelScheduledValues(now);
    this.master.gain.setTargetAtTime(0.28, now, 0.35);
    this.syncToggleButtons();
    if (playFeedback) this.play('click');
  }

  disable() {
    this.enabled = false;
    this.writeSaved('off');
    if (this.ctx && this.master) {
      const now = this.ctx.currentTime;
      this.master.gain.cancelScheduledValues(now);
      this.master.gain.setTargetAtTime(0, now, 0.16);
    }
    this.syncToggleButtons();
  }

  toggle() {
    if (this.enabled) this.disable();
    else this.enable(true);
  }

  play(cue: Cue) {
    if (!this.enabled || !this.ctx || !this.master || document.hidden) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    if (cue === 'hover') {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(980, now);
      osc.frequency.exponentialRampToValueAtTime(1420, now + 0.035);
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(0.045, now + 0.006);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.048);
      osc.connect(g);
      g.connect(this.master);
      osc.start(now);
      osc.stop(now + 0.055);
      return;
    }
    if (cue === 'click') {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(523.25, now);
      osc.frequency.exponentialRampToValueAtTime(659.25, now + 0.09);
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(0.09, now + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);
      osc.connect(g);
      g.connect(this.master);
      osc.start(now);
      osc.stop(now + 0.2);
      return;
    }

    // Section transition harmonic swells.
    const notes =
      cue === 'works'
        ? [196, 293.66]
        : cue === 'mission'
          ? [329.63, 493.88, 659.25]
          : [220, 329.63, 440];
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + i * 0.045);
      g.gain.setValueAtTime(0.0001, now + i * 0.045);
      g.gain.linearRampToValueAtTime(0.065 / notes.length, now + i * 0.045 + 0.08);
      g.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.045 + 0.65);
      osc.connect(g);
      g.connect(this.master!);
      osc.start(now + i * 0.045);
      osc.stop(now + i * 0.045 + 0.7);
    });
    if (this.droneGain) {
      this.droneGain.gain.setTargetAtTime(cue === 'mission' ? 0.14 : 0.22, now, 0.5);
    }
  }
}

new SoundEngine();
