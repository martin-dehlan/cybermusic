export const INSTRUMENTS = [
  "Bass",
  "AGuitar",
  "EGuitar",
  "Drums",
  "Harp",
  "Flute",
  "Percussion",
  "Piano",
  "Saxophone",
  "Triangle",
  "Violine",
  "Vocals",
] as const;

export type Instrument = (typeof INSTRUMENTS)[number];

export const GENRES = [
  "Rock",
  "Pop",
  "Electronic",
  "Hip Hop",
  "Jazz",
  "Classical",
  "R&B",
  "Folk",
  "Metal",
  "Ambient",
  "Reggae",
  "Latin",
  "Other",
] as const;

export type Genre = (typeof GENRES)[number];

/** draft → open → uploaded (mix on IPFS) → meta (NFT metadata on IPFS) → minted. */
export const SONG_STATUSES = ["draft", "open", "uploaded", "meta", "minted"] as const;
export type SongStatus = (typeof SONG_STATUSES)[number];
export type TrackStatus = "open" | "editing" | "uploaded";
export type AuthProvider = "siwe" | "email" | "google" | "github";

export interface User {
  id: string;
  address?: string | null;
  email?: string | null;
  name?: string | null;
  authProvider: AuthProvider;
  createdAt: number;
}

export interface Song {
  id: number;
  name: string;
  duration: number;
  bpm: number;
  image: string;
  genre?: string | null;
  plays?: number;
  creatorId: string;
  status: SongStatus;
  ipfsUrl?: string | null;
  metaUrl?: string | null;
  createdAt: number;
  tracks?: Track[];
}

export interface Track {
  id: number;
  songId: number;
  instrument: Instrument;
  creatorId: string;
  editorId?: string | null;
  editorName?: string | null;
  editorAddress?: string | null;
  status: TrackStatus;
  ipfsUrl?: string | null;
  /** When the uploader confirmed the rights to the current audio (unix seconds, M6.2). */
  rightsConfirmedAt?: number | null;
  /** The LICENCE_VERSION they confirmed. */
  rightsVersion?: string | null;
  createdAt: number;
}
