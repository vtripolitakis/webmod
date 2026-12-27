import type { CorePlayer } from '@modplayjs/core';
import type { AudioCommand, AudioReport } from './audio';
import { openModule } from './module';

declare const sampleRate: number;
declare const currentTime: number;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}
declare function registerProcessor(name: string, processor: typeof AudioWorkletProcessor): void;

class TrackerSource extends AudioWorkletProcessor {
  private core?: CorePlayer;
  private playing = false;
  private repeat = false;
  private muted: boolean[] = [];
  private id = 0;
  private tick = new Float32Array(65536);
  private tickLength = 0;
  private offset = 0;
  private reportedAt = -1;
  private lastOrder = -1;
  private lastRow = -1;
  private loopOrigin = 0;

  constructor() {
    super();
    this.port.onmessage = ({ data }: MessageEvent<AudioCommand>) => {
      if (data.type !== 'load' && data.id !== this.id) return;
      try {
        this.command(data);
      } catch (error) {
        this.fail(error);
      }
    };
  }

  private send(report: AudioReport) {
    this.port.postMessage(report);
  }

  private reset() {
    this.offset = this.tickLength = 0;
    this.lastOrder = this.lastRow = -1;
    this.loopOrigin = this.core?.playState.loopCount ?? 0;
  }

  private command(message: AudioCommand) {
    if (message.type === 'load') {
      this.id = message.id;
      this.playing = false;
      this.core?.destroy();
      this.core = undefined;
      const core = openModule(message.bytes, sampleRate);
      core.startPlayer();
      this.core = core;
      this.muted = message.muted;
      this.repeat = message.repeat;
      this.muted.forEach((value, channel) => core.setChannelMute(channel, value));
      this.reset();
      return;
    }
    const core = this.core;
    if (!core) return;
    switch (message.type) {
      case 'play': this.playing = true; break;
      case 'pause': this.playing = false; break;
      case 'stop':
        this.playing = false;
        core.startPlayer();
        this.muted.forEach((value, channel) => core.setChannelMute(channel, value));
        this.reset();
        break;
      case 'seek':
        if ('timeMs' in message.cue) {
          core.setPosition(message.cue.anchor);
          core.seekTime(message.cue.timeMs);
        } else {
          core.setPosition(message.cue.order, message.cue.row);
        }
        this.reset();
        break;
      case 'mute':
        this.muted[message.channel] = message.muted;
        core.setChannelMute(message.channel, message.muted);
        break;
      case 'repeat':
        this.repeat = message.repeat;
        this.loopOrigin = core.playState.loopCount;
        break;
    }
  }

  private fail(error: unknown) {
    this.playing = false;
    this.send({ type: 'error', id: this.id, message: error instanceof Error ? error.message : 'Playback failed.' });
  }

  private nextTick(core: CorePlayer) {
    const length = core.frame(this.tick);
    const position = core.playState;
    if (length <= 0 || (!this.repeat && position.loopCount > this.loopOrigin)) {
      this.playing = false;
      this.send({ type: 'ended', id: this.id });
      return false;
    }
    if (length > this.tick.length) throw new Error('The playback tick exceeds the audio buffer.');
    this.offset = 0;
    this.tickLength = length;
    if (position.ord !== this.lastOrder || position.row !== this.lastRow || currentTime - this.reportedAt >= 0.05) {
      this.lastOrder = position.ord;
      this.lastRow = position.row;
      this.reportedAt = currentTime;
      const volumeBase = (core.module?.volbase ?? 64) * 16;
      this.send({
        type: 'position', id: this.id, order: position.ord, row: position.row,
        timeMs: Math.max(0, position.timeMs - length * 500 / sampleRate),
        bpm: position.bpm, speed: position.speed,
        levels: core.channelStates.slice(0, core.channels).map((channel, index) =>
          this.muted[index] ? 0 : Math.min(1, channel.info_finalvol / volumeBase)),
      });
    }
    return true;
  }

  process(_inputs: Float32Array[][], outputs: Float32Array[][]) {
    const [left, right] = outputs[0];
    const core = this.core;
    if (!left || !right || !core || !this.playing) return true;
    try {
      for (let frame = 0; frame < left.length; frame++) {
        if (this.offset >= this.tickLength && !this.nextTick(core)) break;
        left[frame] = this.tick[this.offset++];
        right[frame] = this.tick[this.offset++];
      }
    } catch (error) {
      this.fail(error);
    }
    return true;
  }
}

registerProcessor('tracker-source', TrackerSource);
