/** Who runs the site, as GET /api/impressum returns it. */
export interface Impressum {
  name: string;
  /** Postal address, one entry per line. */
  address: string[];
}
