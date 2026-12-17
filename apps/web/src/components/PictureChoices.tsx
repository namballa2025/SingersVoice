/**
 * The singer's two picture choices, the same two rows wherever they appear (Settings → Camera, the Studio's Camera &
 * zoom sheet, the meet's Picture sheet — offline performances and live meets alike): what their picture is — them cut
 * out on the stage, or their camera as it is — and AUTOZOOM: off (the default), their frame holds them head to chest,
 * centred, and follows with a glide when they or the camera move ('follow'); on, the SHOW (the recording, the film,
 * the audience's picture) pushes in on whoever is singing — when more than one singer is on it ('voice';
 * video/framing.ts, showRecorder.ts). The singer's own stage always holds them head to chest (16 Dec 19:23: the strip is
 * small, the picture must stand still). A plain switch; a tap applies at once.
 */
import type { Picture } from '../video/framing.ts';
import { appSettings, updateApp } from '../state/settings.ts';
import { Field, Seg, Switch } from './ui.tsx';

export const PICTURE_LABELS: Record<Picture, string> = { cutout: 'Me on the stage', camera: 'My camera as it is' };
export const AUTOZOOM_LABEL = 'Auto zoom';

export function PictureChoices(props: { compact?: boolean }) {
  const app = appSettings.value;
  const autozoom = app.framing === 'voice';
  return (
    <>
      <Field label="My picture" hint={props.compact ? undefined : 'Me on the stage: you are cut out of your room and stand on the stage with the others. My camera as it is: your camera picture, your room and all — no stage behind you.'}>
        <Seg<Picture> ariaLabel="My picture" value={app.picture} onChange={(v) => updateApp({ picture: v })} options={[{ v: 'cutout', label: PICTURE_LABELS.cutout }, { v: 'camera', label: PICTURE_LABELS.camera }]} />
      </Field>
      <div data-autozoom={autozoom ? 'on' : 'off'}>
        <Switch
          checked={autozoom}
          onChange={(v) => updateApp({ framing: v ? 'voice' : 'follow' })}
          label={AUTOZOOM_LABEL}
          hint={props.compact ? 'Your own stage always holds you head to chest. On: in the recording and for the audience, with more than one singer on the stage, the picture pushes in on whoever is singing, out again in the breaks.' : 'Your own stage always holds you head to chest, centred — when you shift in your chair or the camera moves, the frame follows with one smooth glide; nothing zooms on your screen. On: in the recording and for the audience — when more than one singer is on the stage (a join, a live meet) — the picture pushes in on whoever is singing, back out to head and chest in the breaks between phrases (a breath never moves it). A solo recording stays head to chest.'}
        />
      </div>
    </>
  );
}
