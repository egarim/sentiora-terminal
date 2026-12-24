import { Composition } from 'remotion';
import { Episode001, EPISODE_001_FRAMES } from './Episode001';
import { Episode002, EPISODE_002_FRAMES } from './Episode002';
import { Episode003, EPISODE_003_FRAMES } from './Episode003';

const EPISODES = [
  { id: 'ep001', component: Episode001, durationInFrames: EPISODE_001_FRAMES },
  { id: 'ep002', component: Episode002, durationInFrames: EPISODE_002_FRAMES },
  { id: 'ep003', component: Episode003, durationInFrames: EPISODE_003_FRAMES },
];
export const Root = () => EPISODES.flatMap(episode => [
  <Composition key={episode.id} {...episode} fps={30} width={1920} height={1080} />,
  <Composition key={`${episode.id}-vertical`} {...episode} id={`${episode.id}-vertical`} fps={30} width={1080} height={1920} />,
]);
