import Link from "next/link";

import { LEGAL_STATUS, t, type LegalBlock, type LegalDocument } from "@cloxa/i18n";

import { SITE_WIDTH, SiteChrome } from "./SiteChrome";

export function Block({ block }: { block: LegalBlock }) {
  switch (block.kind) {
    case "p":
      return <p>{block.text}</p>;
    case "list":
      return (
        <ul className="ml-5 list-disc space-y-2 marker:text-ink-3">
          {block.items.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      );
    case "table":
      return (
        <div className="overflow-x-auto rounded-group bg-surface print:overflow-visible">
          <table className="w-full min-w-[32rem] border-collapse text-left text-subhead">
            <thead>
              <tr className="border-b border-separator">
                {block.head.map((cell) => (
                  <th key={cell} scope="col" className="px-4 py-3 font-semibold">
                    {cell}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row) => (
                <tr
                  key={row[0]}
                  className="break-inside-avoid border-b border-separator last:border-b-0"
                >
                  {row.map((cell, index) => (
                    <td
                      key={cell}
                      className={index === 0 ? "px-4 py-3 font-semibold" : "px-4 py-3"}
                    >
                      {cell}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case "form":
      // Empty lines to fill in on a printed or PDF copy (parties, signatures).
      return (
        <div className="break-inside-avoid rounded-group border border-line p-5">
          <p className="font-semibold">{block.title}</p>
          <dl className="mt-2 space-y-4">
            {block.fields.map((field) => (
              <div key={field} className="flex items-end gap-3">
                <dt className="shrink-0">{field}:</dt>
                <dd className="h-10 flex-1 border-b border-ink-3">
                  <span className="sr-only">{t("legal.formBlank")}</span>
                </dd>
              </div>
            ))}
          </dl>
        </div>
      );
  }
}

/**
 * A legal text: a clear "concept" notice first (until `LEGAL_STATUS` is
 * "final"), a table of contents, then the sections at a comfortable reading
 * width and size. Prints cleanly: header, footer and the table of contents
 * stay off paper, so an owner can print or save the agreement as a PDF.
 */
export function LegalPage({ document }: { document: LegalDocument }) {
  return (
    <SiteChrome>
      {/* The reading column sits inside the site width: two max-widths on one element fight. */}
      <article className={`${SITE_WIDTH} pt-8 md:pt-16`}>
        <div className="max-w-3xl">
          {LEGAL_STATUS === "concept" ? (
            <div role="note" className="mb-8 rounded-group bg-surface p-5">
              <p className="text-headline text-attention">{t("legal.draftBanner")}</p>
              <p className="mt-1 text-subhead text-ink-2">{t("legal.draftNote")}</p>
            </div>
          ) : null}

          <h1 className="text-large-title break-words hyphens-auto md:text-[44px] md:leading-[1.1]">
            {document.title}
          </h1>
          {document.version ? (
            <p className="mt-2 text-subhead font-semibold">
              {t("legal.version", { version: document.version })}
            </p>
          ) : null}
          <p className="mt-2 text-subhead text-ink-2">
            <time dateTime={document.updatedIso}>
              {t("legal.updated", { date: document.updatedLabel })}
            </time>
          </p>
          <p className="mt-6 text-body text-ink-2">{document.intro}</p>

          <nav
            aria-labelledby="legal-toc"
            className="mt-8 rounded-group bg-surface p-5 print:hidden"
          >
            <h2 id="legal-toc" className="text-headline">
              {t("legal.tocHeading")}
            </h2>
            <ol className="mt-3 space-y-1">
              {document.sections.map((section) => (
                <li key={section.id}>
                  <a
                    href={`#${section.id}`}
                    className="focus-ring inline-flex min-h-touch-target items-center rounded-control underline"
                  >
                    {section.heading}
                  </a>
                </li>
              ))}
            </ol>
          </nav>

          <div className="mt-4 space-y-12 pb-8">
            {document.sections.map((section) => (
              <section key={section.id} id={section.id} className="scroll-mt-6">
                <h2 className="mt-12 break-after-avoid text-title-2 font-semibold">
                  {section.heading}
                </h2>
                <div className="mt-4 space-y-4 text-body leading-relaxed">
                  {section.blocks.map((block, index) => (
                    <Block key={index} block={block} />
                  ))}
                </div>
              </section>
            ))}
          </div>

          <p className="print:hidden">
            <Link
              href="/"
              className="focus-ring inline-flex min-h-touch-target items-center rounded-control underline"
            >
              {t("legal.back")}
            </Link>
          </p>
        </div>
      </article>
    </SiteChrome>
  );
}
