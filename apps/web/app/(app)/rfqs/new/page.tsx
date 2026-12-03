import { PageHead, Card } from '@/components/ui';
import { T } from '@/components/T';

export default function NewRfqPage() {
  return (
    <div className="page narrow">
      <PageHead title={<T>New RFQ</T>} />
      <Card className="card-pad"><p style={{ margin: 0 }}><T>The New RFQ form arrives in the next build round.</T></p></Card>
    </div>
  );
}
