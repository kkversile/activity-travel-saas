import { MediaSection } from './ExperienceStep';
import type { WizardStepProps } from './types';

export default function PhotosStep({ revisionForm, adminContext, snapshot, locked, editorV2, onRefresh, onError, onUploadBusyChange, onRegisterPhotoSave }: WizardStepProps & {
  onUploadBusyChange?: (busy: boolean) => void;
  onRegisterPhotoSave?: (save: (() => Promise<boolean>) | null) => void;
}) {
  if (!snapshot.revision) return <div className="experience-step-card"><h3>Photos &amp; video</h3><p>Save the draft first, then add verified images or a hosted video.</p></div>;
  return <div className="experience-step-stack"><MediaSection form={adminContext ? undefined : revisionForm} revision={snapshot.revision} locked={locked} editorV2={editorV2} onRefresh={onRefresh} onError={onError} onUploadBusyChange={onUploadBusyChange} onRegisterPhotoSave={onRegisterPhotoSave} /></div>;
}
