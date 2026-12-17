import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { getPoll, type PollOptionView } from "@this-or-this/shared";
import { ImageResponse } from "next/og";
import sharp from "sharp";
import { z } from "zod";
import { pollHeadline } from "@/lib/poll-text";
import { createPublicClient } from "@/lib/supabase/public";

/*
 * The picture shown when someone shares a poll's link (in Messages, WhatsApp, Slack, ...).
 * Drawn in the poster style: the poll's question and its options as sticker cards.
 * Read as a visitor without a session, so hidden or removed polls get only the generic card.
 */

export const alt = "A poll on ThisOrThis";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

const INK = "#121212";
const YELLOW = "#ffd84d";
const TINTS = ["#ff8a65", "#7ed6a7", "#8fb3ff", "#c9a7ff"];
const TILTS = [-2, 2, -1.2, 1.2];

const fonts = Promise.all([
  readFile(join(process.cwd(), "assets/fonts/BricolageGrotesque-ExtraBold.woff")),
  readFile(join(process.cwd(), "assets/fonts/Inter-SemiBold.woff")),
]);

export default async function Image({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const [bricolage, inter] = await fonts;
  const poll = z.uuid().safeParse(id).success ? await getPoll(await createPublicClient(), id) : null;
  const visible = poll?.ok && poll.value ? poll.value : null;

  // Download the pictures here (rather than letting the renderer do it) so a picture that fails
  // to load becomes a plain colored card instead of breaking the whole image.
  const pictures = visible ? await Promise.all(visible.options.map((o) => loadPicture(o))) : [];

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          background: YELLOW,
          color: INK,
          padding: "44px 56px",
          fontFamily: "Inter",
        }}
      >
        <Logo />
        {visible ? (
          // A real column box: the renderer lays fragments out as a row.
          <div style={{ display: "flex", flexDirection: "column", flex: 1 }}>
            <Headline text={pollHeadline(visible.title, visible.options.map((o) => o.label))} />
            <div style={{ display: "flex", flex: 1, gap: 28, position: "relative", marginTop: 8 }}>
              {visible.options.map((option, i) => (
                <OptionCard key={option.id} option={option} picture={pictures[i] ?? null} index={i} />
              ))}
              {visible.options.length === 2 && <VsBadge />}
            </div>
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", flex: 1, justifyContent: "center", gap: 20 }}>
            <div style={{ fontFamily: "Bricolage", fontSize: 92, lineHeight: 1 }}>This or this?</div>
            <div style={{ fontSize: 40 }}>Pick one. See if the crowd agrees.</div>
          </div>
        )}
      </div>
    ),
    {
      ...size,
      fonts: [
        { name: "Bricolage", data: bricolage, weight: 800, style: "normal" },
        { name: "Inter", data: inter, weight: 600, style: "normal" },
      ],
      // Shorter than the default (a year): if moderators remove a poll, its preview should stop
      // being served from caches reasonably soon.
      headers: { "cache-control": "public, max-age=3600" },
    },
  );
}

function Logo() {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 10, fontFamily: "Bricolage", fontSize: 40 }}>
      <span>THIS</span>
      <span
        style={{ display: "flex", background: INK, color: YELLOW, borderRadius: 14, padding: "0 12px 4px", transform: "rotate(-4deg)" }}
      >
        or
      </span>
      <span>THIS</span>
    </div>
  );
}

function Headline({ text }: { text: string }) {
  const shown = text.length > 90 ? `${text.slice(0, 87)}…` : text;
  const fontSize = shown.length > 60 ? 48 : shown.length > 32 ? 58 : 70;
  return (
    <div style={{ display: "flex", fontFamily: "Bricolage", fontSize, lineHeight: 1.08, margin: "22px 0 26px" }}>
      {shown}
    </div>
  );
}

function OptionCard({ option, picture, index }: { option: PollOptionView; picture: string | null; index: number }) {
  const label = option.label && option.label.length > 40 ? `${option.label.slice(0, 38)}…` : option.label;
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        flex: 1,
        overflow: "hidden",
        borderRadius: 26,
        border: `5px solid ${INK}`,
        boxShadow: `8px 8px 0 ${INK}`,
        background: picture ? "#ffffff" : TINTS[index % TINTS.length],
        transform: `rotate(${TILTS[index % TILTS.length]}deg)`,
      }}
    >
      {/* No fragments here: the renderer lays them out as a row. */}
      {picture && (
        // The renderer needs a sized box for the picture: this one fills the card above the label.
        <div style={{ display: "flex", flex: 1, minHeight: 0, overflow: "hidden" }}>
          {/* eslint-disable-next-line @next/next/no-img-element -- rendered to a PNG, not a page */}
          <img src={picture} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} />
        </div>
      )}
      {picture && label && (
        <div style={{ display: "flex", borderTop: `5px solid ${INK}`, padding: "8px 18px", fontFamily: "Bricolage", fontSize: 30 }}>
          {label}
        </div>
      )}
      {!picture && (
        <div
          style={{
            display: "flex",
            flex: 1,
            alignItems: "center",
            justifyContent: "center",
            textAlign: "center",
            padding: 20,
            fontFamily: "Bricolage",
            fontSize: label && label.length > 16 ? 38 : 52,
          }}
        >
          {label ?? ""}
        </div>
      )}
    </div>
  );
}

function VsBadge() {
  return (
    <div
      style={{
        position: "absolute",
        left: "50%",
        top: "50%",
        width: 96,
        height: 96,
        marginLeft: -48,
        marginTop: -48,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        borderRadius: 48,
        background: INK,
        color: YELLOW,
        fontFamily: "Bricolage",
        fontSize: 36,
        transform: "rotate(-6deg)",
      }}
    >
      VS
    </div>
  );
}

/**
 * The option's picture as a JPEG data URL, or null if it has none or it couldn't be loaded in
 * time. Converted with sharp because the renderer can't draw WebP (most uploads are WebP), and
 * shrunk to preview size so the image stays small.
 */
async function loadPicture(option: PollOptionView): Promise<string | null> {
  if (!option.imageUrl) return null;
  try {
    const res = await fetch(option.imageUrl, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) return null;
    const jpeg = await sharp(Buffer.from(await res.arrayBuffer()))
      .resize(720, 720, { fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 80 })
      .toBuffer();
    return `data:image/jpeg;base64,${jpeg.toString("base64")}`;
  } catch {
    return null;
  }
}
