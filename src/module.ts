import { CorePlayer, type Event, FX } from '@modplayjs/core';
import { createSoftMixerPlugin } from '@modplayjs/dsp-softmixer';
import { plugin as impulseTracker } from '@modplayjs/fmt-it';
import { plugin as proTracker } from '@modplayjs/fmt-mod';

export function openModule(bytes: Uint8Array, rate?: number) {
  const core = new CorePlayer();
  core.registries.registerFormat(impulseTracker);
  core.registries.registerFormat(proTracker);
  core.registries.registerDsp(createSoftMixerPlugin());
  core.loadModule(bytes);
  core.setDsp('softmixer');
  if (rate) core.setSampleRate(rate);
  const module = core.module;
  if (!module?.xxo.some(pattern => module.patterns[pattern]?.rows)) {
    throw new Error('The module has no playable patterns.');
  }
  return core;
}

export const hex = (number: number, width = 2) => number.toString(16).toUpperCase().padStart(width, '0');

const pitches = ['C-', 'C#', 'D-', 'D#', 'E-', 'F-', 'F#', 'G-', 'G#', 'A-', 'A#', 'B-'];
const specialNotes: Record<number, string> = { 129: '===', 130: '^^^', 131: '~~~', 132: '^^^' };
const itCommands = new Map<number, string>([
  [FX.FX_S3M_SPEED, 'A'], [FX.FX_JUMP, 'B'], [FX.FX_IT_BREAK, 'C'], [FX.FX_BREAK, 'C'],
  [FX.FX_VOLSLIDE, 'D'], [FX.FX_PORTA_DN, 'E'], [FX.FX_PORTA_UP, 'F'], [FX.FX_TONEPORTA, 'G'],
  [FX.FX_VIBRATO, 'H'], [FX.FX_TREMOR, 'I'], [FX.FX_ARPEGGIO, 'J'], [FX.FX_S3M_ARPEGGIO, 'J'],
  [FX.FX_VIBRA_VSLIDE, 'K'], [FX.FX_TONE_VSLIDE, 'L'], [FX.FX_TRK_VOL, 'M'], [FX.FX_TRK_VSLIDE, 'N'],
  [FX.FX_OFFSET, 'O'], [FX.FX_IT_PANSLIDE, 'P'], [FX.FX_PANSLIDE, 'P'], [FX.FX_MULTI_RETRIG, 'Q'],
  [FX.FX_TREMOLO, 'R'], [FX.FX_EXTENDED, 'S'], [FX.FX_IT_BPM, 'T'], [FX.FX_S3M_BPM, 'T'],
  [FX.FX_FINE_VIBRATO, 'U'], [FX.FX_GLOBALVOL, 'V'], [FX.FX_GVOL_SLIDE, 'W'], [FX.FX_SETPAN, 'X'],
  [FX.FX_PANBRELLO, 'Y'], [FX.FX_MACRO, 'Z'],
]);

export function formatCell(event: Event, impulse: boolean) {
  const note = event.note - 1;
  // libxmp's MOD period conversion calls period 428 C-5. ProTracker displays it as C-2.
  const octave = Math.floor(note / 12) - (impulse ? 0 : 3);
  const hasEffect = event.fxt !== 0 || event.fxp !== 0;
  const command = impulse ? itCommands.get(event.fxt) ?? '?' : hex(event.fxt, 1);
  let argument = event.fxp;
  if (impulse && event.fxt === FX.FX_EXTENDED) {
    const subcommand = ({ 0x3: 0x1, 0x4: 0x3, 0x5: 0x2, 0x6: 0xB, 0x7: 0x4 } as Record<number, number>)[argument >> 4];
    if (subcommand !== undefined) argument = (subcommand << 4) | (argument & 15);
  }
  return {
    note: event.note > 0 ? specialNotes[event.note] ?? `${pitches[note % 12]}${octave}` : '',
    instrument: event.ins > 0 ? hex(event.ins) : '',
    volume: event.vol > 0 ? String(event.vol - 1).padStart(2, '0') : '',
    effect: hasEffect ? `${command}${hex(argument)}` : '',
  };
}
