import Link from "next/link";

import { client } from "@/lib/sanity/client";
import { siteSettingsQuery } from "@/lib/sanity/queries";
import type { SiteSettings } from "@/lib/sanity/types";
import { googleMapsUrl, LEXINGTON_COORDS } from "@/lib/maps";
import { phoneHref, whatsappNumberOf, whatsappUrl } from "@/lib/format";
import { OLYMPIAN_URL } from "@/lib/olympian";
import styles from "./SiteFooter.module.css";

// Muted, desaturated theme so the map thumbnail sits quietly in the dark
// footer instead of clashing with Google's default bright red/green style.
const MAP_STYLE = [
  "feature:all|element:geometry|saturation:-65|lightness:-8",
  "feature:water|element:geometry|color:0x263a48",
  "feature:all|element:labels|visibility:off",
  "feature:road|element:geometry|saturation:-70|lightness:15",
  "feature:poi|visibility:off",
].map((rule) => `style=${encodeURIComponent(rule)}`);

function footerMapUrl() {
  const apiKey = process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY;
  const { lat, lng } = LEXINGTON_COORDS;
  const params = [
    `center=${lat},${lng}`,
    "zoom=13",
    "size=280x160",
    "scale=2",
    `markers=color:0xb08d57%7C${lat},${lng}`,
    ...MAP_STYLE,
    `key=${apiKey}`,
  ];
  return `https://maps.googleapis.com/maps/api/staticmap?${params.join("&")}`;
}

export async function SiteFooter() {
  const siteSettings = await client.fetch<SiteSettings>(siteSettingsQuery);

  return (
    <footer className={styles.footer}>
      <div className="wrap">
        <div className={styles.top}>
          <div>
            <div className={styles.brand}>
              The Lexington
              <small>
                <a href={OLYMPIAN_URL} target="_blank" rel="noopener" className="devLink">
                  An Olympian Development
                </a>
              </small>
            </div>
            <a
              className={styles.mapThumb}
              href={googleMapsUrl()}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="View The Lexington's location on Google Maps"
            >
              {/* Far down every page: lazy, so it stops competing with the photo at the top. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={footerMapUrl()}
                alt="Map showing The Lexington's location in Shiashie, East Legon"
                width={280}
                height={160}
                loading="lazy"
                decoding="async"
              />
            </a>
          </div>
          <div className={styles.links}>
            <div>
              <p className={styles.groupTitle}>Explore</p>
              <Link href="/residences">Residences</Link>
              <Link href="/amenities">Amenities</Link>
              <Link href="/gallery">Gallery</Link>
              <Link href="/progress">Progress</Link>
              <Link href="/invest">How to Buy</Link>
            </div>
            <div>
              <p className={styles.groupTitle}>Contact</p>
              <a href={phoneHref(siteSettings.contactPhone)}>{siteSettings.contactPhone}</a>
              <a
                href={whatsappUrl(whatsappNumberOf(siteSettings), "Hi, I'm interested in The Lexington.")}
                target="_blank"
                rel="noopener noreferrer"
              >
                Message on WhatsApp
              </a>
              <a href={`mailto:${siteSettings.contactEmail}`}>{siteSettings.contactEmail}</a>
              <Link href="/visit">Book a Site Visit</Link>
              <Link href="/reserve">Reserve a Unit</Link>
              <Link href="/buying-from-abroad">Buying from Abroad</Link>
            </div>
          </div>
        </div>
        <div className={styles.bottom}>
          <span>
            © {new Date().getFullYear()}{" "}
            <a href={OLYMPIAN_URL} target="_blank" rel="noopener" className="devLink">
              Olympian Developments
            </a>
            . All rights reserved.{" "}
            <Link href="/privacy">Privacy Policy</Link> · <Link href="/terms">Terms of Use</Link>
          </span>
          <a href={googleMapsUrl()} target="_blank" rel="noopener noreferrer">
            {siteSettings.officeAddress}
          </a>
        </div>
      </div>
    </footer>
  );
}
