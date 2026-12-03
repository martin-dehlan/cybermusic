import { INSTRUMENT_LABELS } from "../instruments";

const SIZES = { sm: "size-10 text-base", lg: "size-16 text-2xl" } as const;

/** A user's avatar: their chosen instrument photo, or the initial of their display name. */
export function Avatar({
  avatar,
  displayName,
  size = "lg",
}: {
  avatar: string | null;
  displayName: string;
  size?: keyof typeof SIZES;
}) {
  if (avatar && Object.hasOwn(INSTRUMENT_LABELS, avatar)) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- static asset, no optimizer on Workers
      <img
        src={`/instruments/${avatar}-md.jpg`}
        alt=""
        className={`${SIZES[size]} rounded-full object-cover`}
      />
    );
  }
  return (
    <div aria-hidden className={`${SIZES[size]} rounded-full bg-zinc-800 flex items-center justify-center font-bold`}>
      {displayName.charAt(0).toUpperCase()}
    </div>
  );
}
