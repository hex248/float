// for shaders that move. stages that share a clock show the same moment without having to talk to each other
export type Clock = { isPlaying: boolean; at: number; since: number };

export const startClock = (at = 0): Clock => ({ isPlaying: true, at, since: performance.now() });
export const stopClock = (at: number): Clock => ({ isPlaying: false, at, since: 0 });

export const readClock = ({ isPlaying, at, since }: Clock): number =>
  isPlaying ? at + (performance.now() - since) / 1000 : at;
