import { Composition } from 'remotion';
import { Episode001, EPISODE_001_FRAMES } from './Episode001';

export const Root = () => (
  <>
    <Composition id="ep001" component={Episode001} durationInFrames={EPISODE_001_FRAMES} fps={30} width={1920} height={1080} />
    <Composition id="ep001-vertical" component={Episode001} durationInFrames={EPISODE_001_FRAMES} fps={30} width={1080} height={1920} />
  </>
);
