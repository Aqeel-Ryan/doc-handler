import { PageHead } from '@/components/ui';
import { LangProvider, T } from '@/components/T';
import { Specimen } from '@/components/features/design/Specimen';

/** The design system on one page, in left-to-right English and right-to-left Arabic side by side. Each pane has its own language, so the same components show both. */
export default function DesignPage() {
  return (
    <div className="page">
      <PageHead title={<T>Design system</T>} lead={<T>The colours, type and parts every screen is built from, shown in both directions.</T>} />
      <div className="design-pair">
        <LangProvider lang="en"><section className="design-pane" dir="ltr" lang="en" data-testid="design-ltr"><Specimen /></section></LangProvider>
        <LangProvider lang="ar"><section className="design-pane" dir="rtl" lang="ar" data-testid="design-rtl"><Specimen /></section></LangProvider>
      </div>
    </div>
  );
}
