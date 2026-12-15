import { KioskShell } from "@/components/kiosk/KioskShell";
import { Skeleton, SkeletonRegion } from "@/components/ui/Skeleton";

/** Pairing while it loads: the small centred card with its field, nothing more. */
export default function KioskPairLoading() {
  return (
    <KioskShell className="items-center justify-center p-6">
      <div className="w-full max-w-lg rounded-hero bg-card p-8 shadow-card">
        <SkeletonRegion className="flex flex-col gap-6">
          <Skeleton className="h-10 w-2/3" />
          <Skeleton className="h-6 w-full" />
          <Skeleton className="h-16 w-full rounded-control" />
        </SkeletonRegion>
      </div>
    </KioskShell>
  );
}
