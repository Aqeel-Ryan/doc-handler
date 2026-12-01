import { T } from '@/components/T';
import { ButtonLink } from '@/components/ui';

/** Shown for a page that does not exist or that this person's role may not use (the two look the same on purpose). */
export default function NotAvailable() {
  return (
    <div className="page-head">
      <h1><T>This page is not available</T></h1>
      <p className="secondary"><T>It may have moved, or it may not be part of your role. Go back to your work and try from there.</T></p>
      <ButtonLink href="/"><T>Back to my work</T></ButtonLink>
    </div>
  );
}
