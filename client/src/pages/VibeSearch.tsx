import { Link } from 'react-router-dom';
import { EntryPage } from '@/components/entry-page/entry-page';
import { VibeSearchWidget } from '@/components/vibe-search/vibe-search-widget';
import { Button } from '@/components/ui/button';

export default function VibeSearchPage() {
  return (
    <EntryPage contentClassName="max-w-2xl">
      <div className="flex flex-col items-center gap-6">
        <VibeSearchWidget />
        <div className="flex flex-wrap items-center justify-center gap-3">
          <Button asChild variant="default">
            <Link to="/demo/guest">Try the full guest room</Link>
          </Button>
          <Button asChild variant="outline">
            <Link to="/signup">Create a DJ account</Link>
          </Button>
        </div>
      </div>
    </EntryPage>
  );
}
