import workletUrl from './tracker-worklet.ts?worker&url';

export type Cue = { timeMs: number; anchor: number } | { order: number; row: number };

export type AudioCommand =
  | { type: 'load'; id: number; bytes: Uint8Array; muted: boolean[]; repeat: boolean }
  | { type: 'play' | 'pause' | 'stop'; id: number }
  | { type: 'seek'; id: number; cue: Cue }
  | { type: 'mute'; id: number; channel: number; muted: boolean }
  | { type: 'repeat'; id: number; repeat: boolean };

export type AudioReport =
  | { type: 'position'; id: number; order: number; row: number; timeMs: number; speed: number; bpm: number; levels: number[] }
  | { type: 'ended'; id: number }
  | { type: 'error'; id: number; message: string };

export class TrackerAudio {
  private context?: AudioContext;
  private worklet?: AudioWorkletNode;
  private gain?: GainNode;
  private opening?: Promise<void>;
  private volume = 0.75;
  analyser?: AnalyserNode;

  constructor(private readonly onReport: (report: AudioReport) => void) {}

  async ready() {
    if (!window.AudioContext) throw new Error('This browser does not support Web Audio.');
    const context = this.context ??= new AudioContext({ latencyHint: 'interactive' });
    if (!context.audioWorklet) throw new Error('Open the player on localhost or HTTPS to enable audio.');
    const resumed = context.resume();
    this.opening ??= context.audioWorklet.addModule(workletUrl).then(() => {
      const worklet = new AudioWorkletNode(context, 'tracker-source', {
        numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2],
      });
      const gain = context.createGain();
      const analyser = context.createAnalyser();
      analyser.fftSize = 2048;
      worklet.port.onmessage = ({ data }: MessageEvent<AudioReport>) => this.onReport(data);
      worklet.connect(gain).connect(analyser).connect(context.destination);
      gain.gain.value = this.volume;
      this.worklet = worklet;
      this.gain = gain;
      this.analyser = analyser;
    }).catch(error => {
      this.opening = undefined;
      throw error;
    });
    await Promise.all([resumed, this.opening]);
  }

  send(command: AudioCommand) {
    this.worklet?.port.postMessage(command);
  }

  setVolume(volume: number) {
    this.volume = volume;
    if (this.context && this.gain) this.gain.gain.setTargetAtTime(volume, this.context.currentTime, 0.015);
  }
}
