/**
 * The places near The Lexington and the drive to each, as the home page shows them (components/ProximityGrid.tsx).
 * One list, so the chat assistant gives the same times as the website (Niko, 22 Dec 2026: "any information that is on
 * the website it can serve to customers").
 */
export const NEARBY_PLACES: ReadonlyArray<{ place: string; time: string }> = [
  { place: "Lycée Français", time: "4 min" },
  { place: "Legon City Mall", time: "5 min" },
  { place: "Accra Mall", time: "6 min" },
  { place: "Kotoka Int'l Airport", time: "7 min" },
  { place: "Al Rayan School", time: "8 min" },
  { place: "Galaxy International School", time: "9 min" },
  { place: "A&C Mall", time: "9 min" },
  { place: "37 Military Hospital", time: "10 min" },
  { place: "Lincoln Community School", time: "11 min" },
];
