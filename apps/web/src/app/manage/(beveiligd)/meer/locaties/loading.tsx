import { SkeletonList, SkeletonTitle } from "@/components/ui/Skeleton";

/** Locations while they load. */
export default function SitesLoading() {
  return (
    <div className="flex flex-col pb-10">
      <SkeletonTitle />
      <div className="flex flex-col gap-8 px-gutter md:px-gutter-desktop">
        <SkeletonList rows={3} subtitle value />
      </div>
    </div>
  );
}
