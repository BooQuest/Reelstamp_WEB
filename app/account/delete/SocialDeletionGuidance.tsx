'use client';

import { useUiText } from '@/app/i18n/LocaleProvider';
import { socialDeletionGuidance, type SocialDeletionStatus } from '@/app/lib/account-deletion/social';

export default function SocialDeletionGuidance({ social, hasReceipt }: { social: SocialDeletionStatus; hasReceipt: boolean }) {
  const t = useUiText();
  const guidance = socialDeletionGuidance(social, hasReceipt);
  if (!guidance) return null;
  return <div>
    <p>{t(guidance.message)}</p>
    {guidance.url && <a className="underline" href={guidance.url} target="_blank" rel="noopener noreferrer">{t('연결 해제 방법')}</a>}
  </div>;
}
