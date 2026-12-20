import { PAGE_LABEL, type PageKey } from '../app/nav';

/** A page not yet ported (WORKPLAN step 3): the same page in the current console. */
export default function NotPorted({ page }: { page: PageKey }) {
  return (
    <div className="p-4 sm:p-6" data-testid="not-ported" data-page={page}>
      <h2 className="mb-2 font-display text-lg font-bold">{PAGE_LABEL[page]}</h2>
      <p className="text-sm text-civic-neutral-600">Not in the new console yet. <a className="font-semibold text-civic-secondary underline" href={`/console/#${page}`}>Open {PAGE_LABEL[page]} in the current console</a>.</p>
    </div>
  );
}
