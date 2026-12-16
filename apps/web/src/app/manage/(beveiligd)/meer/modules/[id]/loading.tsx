import { PageContent } from "@/components/ui/PageContent";
import { SkeletonList, SkeletonRegion, SkeletonTitle } from "@/components/ui/Skeleton";

/** A module's page while it loads: the switch, the explanation and the settings. */
export default function ModuleDetailLoading() {
  return (
    <PageContent>
      <SkeletonRegion>
        <SkeletonTitle back />
        <div className="flex flex-col gap-7 px-gutter pb-10 md:px-gutter-desktop">
          <SkeletonList rows={1} subtitle value />
          <SkeletonList rows={1} header />
          <SkeletonList rows={1} header value />
        </div>
      </SkeletonRegion>
    </PageContent>
  );
}
