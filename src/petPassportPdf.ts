import { jsPDF } from "jspdf";
import { signedPhoto } from "./api";
import { ageLabel, countdown, formatDate, today } from "./dates";
import type { Pet, PetData, Profile } from "./types";

const PAGE_W = 1240;
const PAGE_H = 1754;
const MARGIN = 74;
const CONTENT_W = PAGE_W - MARGIN * 2;
const BOTTOM_LIMIT = PAGE_H - 96;

const ORANGE = "#fd6f00";
const CHARCOAL = "#1e1e1e";
const INK = "#111111";
const MUTED = "#555555";
const BORDER = "#e3e3e3";
const CARD_BG = "#fafafa";

const SANS = '"Plus Jakarta Sans", "Noto Sans Georgian", sans-serif';
const HEADING = '"Poppins", "Plus Jakarta Sans", "Noto Sans Georgian", sans-serif';

async function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string[] {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) return [];
  const words = clean.split(" ");
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    const next = current ? `${current} ${word}` : word;
    if (ctx.measureText(next).width <= maxWidth) {
      current = next;
      continue;
    }
    if (current) lines.push(current);
    if (ctx.measureText(word).width <= maxWidth) {
      current = word;
      continue;
    }
    let chunk = "";
    for (const ch of word) {
      if (ctx.measureText(chunk + ch).width > maxWidth && chunk) {
        lines.push(chunk);
        chunk = ch;
      } else {
        chunk += ch;
      }
    }
    current = chunk;
  }
  if (current) lines.push(current);
  return lines;
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

export async function downloadPetPassportPdf({
  pet,
  data,
  profile,
  userEmail,
}: {
  pet: Pet;
  data: PetData;
  profile: Profile | null;
  userEmail: string;
}): Promise<void> {
  await document.fonts?.ready?.catch(() => undefined);

  let photoImg: HTMLImageElement | null = null;
  try {
    const url = await signedPhoto(pet.photo_path);
    photoImg = await loadImage(url);
  } catch {
    photoImg = null;
  }

  const pages: HTMLCanvasElement[] = [];

  function createPage(): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
    const canvas = document.createElement("canvas");
    canvas.width = PAGE_W;
    canvas.height = PAGE_H;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("USER:PDF-ის შექმნა ვერ მოხერხდა.");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, PAGE_W, PAGE_H);
    pages.push(canvas);
    return { canvas, ctx };
  }

  let { ctx } = createPage();
  let y = 0;

  function ensureSpace(needed: number) {
    if (y + needed <= BOTTOM_LIMIT) return;
    ({ ctx } = createPage());
    // Continuation top bar
    ctx.fillStyle = CHARCOAL;
    ctx.fillRect(0, 0, PAGE_W, 74);
    ctx.fillStyle = ORANGE;
    ctx.fillRect(0, 74, PAGE_W, 5);
    ctx.fillStyle = "#ffffff";
    ctx.font = `700 20px ${HEADING}`;
    ctx.fillText(`PetLog · ${pet.name} — ციფრული პასპორტი`, MARGIN, 45);
    ctx.fillStyle = "#cfcfcf";
    ctx.font = `500 17px ${SANS}`;
    const dateLabel = formatDate(today(), true);
    const dw = ctx.measureText(dateLabel).width;
    ctx.fillText(dateLabel, PAGE_W - MARGIN - dw, 45);
    y = 114;
  }

  function drawSectionTitle(title: string, subtitle?: string) {
    ensureSpace(88);
    ctx.fillStyle = INK;
    ctx.font = `800 26px ${HEADING}`;
    ctx.fillText(title, MARGIN, y + 26);
    if (subtitle) {
      ctx.fillStyle = ORANGE;
      ctx.font = `700 18px ${SANS}`;
      const sw = ctx.measureText(subtitle).width;
      ctx.fillText(subtitle, PAGE_W - MARGIN - sw, y + 25);
    }
    ctx.fillStyle = ORANGE;
    ctx.fillRect(MARGIN, y + 40, 56, 4);
    ctx.fillStyle = BORDER;
    ctx.fillRect(MARGIN + 64, y + 41, CONTENT_W - 64, 2);
    y += 64;
  }

  // Page 1 Header Band (Final-Project CV Header aesthetic)
  const headerH = 264;
  ctx.fillStyle = CHARCOAL;
  ctx.fillRect(0, 0, PAGE_W, headerH);
  ctx.fillStyle = ORANGE;
  ctx.fillRect(0, headerH, PAGE_W, 6);

  // Circular Avatar
  const cx = MARGIN + 82;
  const cy = 132;
  const radius = 76;
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, radius + 4, 0, Math.PI * 2);
  ctx.fillStyle = ORANGE;
  ctx.fill();
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.clip();
  if (photoImg) {
    const scale = Math.max(
      (radius * 2) / photoImg.width,
      (radius * 2) / photoImg.height,
    );
    const dw = photoImg.width * scale;
    const dh = photoImg.height * scale;
    ctx.drawImage(photoImg, cx - dw / 2, cy - dh / 2, dw, dh);
  } else {
    ctx.fillStyle = "#333333";
    ctx.fillRect(cx - radius, cy - radius, radius * 2, radius * 2);
  }
  ctx.restore();

  const textX = MARGIN + 194;
  ctx.fillStyle = ORANGE;
  ctx.font = `700 18px ${SANS}`;
  ctx.fillText("PETLOG · ელექტრონული პასპორტი და სამედიცინო ბარათი", textX, 74);

  ctx.fillStyle = "#ffffff";
  ctx.font = `800 46px ${HEADING}`;
  ctx.fillText(pet.name, textX, 130);

  ctx.fillStyle = "#eaeaea";
  ctx.font = `600 22px ${SANS}`;
  ctx.fillText(
    `${pet.breed} · ${pet.species === "dog" ? "ძაღლი" : "კატა"} · ${pet.gender === "female" ? "მდედრი" : "მამრი"}`,
    textX,
    170,
  );

  ctx.fillStyle = "#b8b8b8";
  ctx.font = `500 18px ${SANS}`;
  const ownerLine = `მფლობელი: ${profile?.display_name || userEmail || "PetLog მომხმარებელი"}${profile?.display_name && userEmail ? ` (${userEmail})` : ""}`;
  ctx.fillText(ownerLine, textX, 208);
  ctx.fillText(`დოკუმენტის თარიღი: ${formatDate(today(), true)}`, textX, 236);

  y = headerH + 40;

  // Identity & Key Facts Grid
  const completedWalks = data.walks.filter((w) => w.ended_at);
  const totalKm =
    completedWalks.reduce((sum, w) => sum + Number(w.distance_m), 0) / 1000;
  const totalCoins = completedWalks.reduce((sum, w) => sum + w.paw_coins, 0);

  const infoItems: [string, string][] = [
    ["ასაკი", ageLabel(pet.birth_date)],
    ["დაბადების თარიღი", formatDate(pet.birth_date, true)],
    ["წონა", `${Number(pet.weight_kg).toLocaleString("ka-GE")} კგ`],
    ["მიკროჩიპი / ტეგი", pet.microchip || "არ არის მითითებული"],
    ["აცრების რაოდენობა", `${data.vaccinations.length} ჩანაწერი`],
    ["სულ სეირნობა / ქულა", `${totalKm.toFixed(2)} კმ · ${totalCoins} PawCoins`],
  ];

  const colW = (CONTENT_W - 24) / 3;
  const cellH = 82;
  for (let i = 0; i < infoItems.length; i++) {
    const col = i % 3;
    const row = Math.floor(i / 3);
    const ix = MARGIN + col * (colW + 12);
    const iy = y + row * (cellH + 12);
    ctx.fillStyle = CARD_BG;
    roundRect(ctx, ix, iy, colW, cellH, 10);
    ctx.fill();
    ctx.strokeStyle = BORDER;
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.fillStyle = MUTED;
    ctx.font = `600 16px ${SANS}`;
    ctx.fillText(infoItems[i][0], ix + 18, iy + 30);

    ctx.fillStyle = INK;
    ctx.font = `700 20px ${HEADING}`;
    const valLines = wrapText(ctx, infoItems[i][1], colW - 36);
    ctx.fillText(valLines[0] || "—", ix + 18, iy + 61);
  }
  y += 2 * (cellH + 12) + 32;

  // Section 1: Vaccinations
  drawSectionTitle(
    "ვაქცინაციები და პროფილაქტიკა",
    `${data.vaccinations.length} ჩანაწერი`,
  );

  if (!data.vaccinations.length) {
    ensureSpace(72);
    ctx.fillStyle = CARD_BG;
    roundRect(ctx, MARGIN, y, CONTENT_W, 64, 10);
    ctx.fill();
    ctx.strokeStyle = BORDER;
    ctx.stroke();
    ctx.fillStyle = MUTED;
    ctx.font = `500 18px ${SANS}`;
    ctx.fillText("ვაქცინაციის ჩანაწერები ჯერ არ არის დამატებული.", MARGIN + 22, y + 39);
    y += 88;
  } else {
    for (const vax of data.vaccinations) {
      ctx.font = `500 18px ${SANS}`;
      const noteLines = vax.notes ? wrapText(ctx, `შენიშვნა: ${vax.notes}`, CONTENT_W - 48) : [];

      const rows: [string, string][] = [
        ["ჩატარების თარიღი", formatDate(vax.administered_on, true)],
        [
          "შემდეგი აცრა",
          vax.due_on ? formatDate(vax.due_on, true) : "არ არის მითითებული",
        ],
      ];
      if (vax.manufacturer) rows.push(["პრეპარატი / მწარმოებელი", vax.manufacturer]);
      if (vax.batch_number) rows.push(["სერიის / პარტიის №", vax.batch_number]);
      if (vax.veterinarian) rows.push(["ვეტერინარი", vax.veterinarian]);
      if (vax.clinic) rows.push(["კლინიკა", vax.clinic]);

      const metaRows = Math.ceil(rows.length / 2);
      const cardH =
        76 +
        metaRows * 38 +
        (noteLines.length ? 16 + noteLines.length * 26 : 0) +
        18;

      ensureSpace(cardH + 14);

      ctx.fillStyle = CARD_BG;
      roundRect(ctx, MARGIN, y, CONTENT_W, cardH, 10);
      ctx.fill();
      ctx.strokeStyle = BORDER;
      ctx.lineWidth = 1.5;
      ctx.stroke();

      // Top bar accent
      ctx.fillStyle = ORANGE;
      roundRect(ctx, MARGIN, y, 5, cardH, 4);
      ctx.fill();

      // Category + Status badge
      let titleY = y + 34;
      if (vax.vaccine_category) {
        ctx.fillStyle = ORANGE;
        ctx.font = `700 15px ${SANS}`;
        ctx.fillText(vax.vaccine_category.toUpperCase(), MARGIN + 24, titleY);
        titleY += 28;
      }

      const statusInfo = vax.due_on
        ? countdown(vax.due_on)
        : { label: "ვადა უცნობია", tone: "sage" as const };
      const badgeColor =
        statusInfo.tone === "rose"
          ? "#dc2626"
          : statusInfo.tone === "amber"
            ? "#d97706"
            : "#059669";

      ctx.font = `700 16px ${SANS}`;
      const badgeTextW = ctx.measureText(statusInfo.label).width;
      ctx.fillStyle = badgeColor;
      ctx.fillText(statusInfo.label, PAGE_W - MARGIN - 24 - badgeTextW, y + 34);

      ctx.fillStyle = INK;
      ctx.font = `700 22px ${HEADING}`;
      const titleLines = wrapText(ctx, vax.name, CONTENT_W - badgeTextW - 80);
      ctx.fillText(titleLines[0] || vax.name, MARGIN + 24, titleY);

      let metaY = titleY + 34;
      const halfW = (CONTENT_W - 60) / 2;
      for (let i = 0; i < rows.length; i++) {
        const col = i % 2;
        const row = Math.floor(i / 2);
        const rx = MARGIN + 24 + col * (halfW + 16);
        const ry = metaY + row * 38;
        ctx.fillStyle = MUTED;
        ctx.font = `600 16px ${SANS}`;
        ctx.fillText(`${rows[i][0]}:`, rx, ry);
        const lw = ctx.measureText(`${rows[i][0]}: `).width;
        ctx.fillStyle = INK;
        ctx.font = `600 16px ${SANS}`;
        const val = wrapText(ctx, rows[i][1], Math.max(80, halfW - lw))[0] || "";
        ctx.fillText(val, rx + lw, ry);
      }

      if (noteLines.length) {
        let ny = metaY + metaRows * 38 + 10;
        ctx.fillStyle = MUTED;
        ctx.font = `500 17px ${SANS}`;
        for (const line of noteLines) {
          ctx.fillText(line, MARGIN + 24, ny);
          ny += 25;
        }
      }

      y += cardH + 14;
    }
    y += 12;
  }

  // Section 2: Vets
  drawSectionTitle("ვეტერინარები და კლინიკები", `${data.vets.length} კონტაქტი`);
  if (!data.vets.length) {
    ensureSpace(72);
    ctx.fillStyle = CARD_BG;
    roundRect(ctx, MARGIN, y, CONTENT_W, 64, 10);
    ctx.fill();
    ctx.strokeStyle = BORDER;
    ctx.stroke();
    ctx.fillStyle = MUTED;
    ctx.font = `500 18px ${SANS}`;
    ctx.fillText("ვეტერინარის კონტაქტი ჯერ არ არის დამატებული.", MARGIN + 22, y + 39);
    y += 88;
  } else {
    for (const vet of data.vets) {
      const vetDetails = [
        vet.clinic ? `კლინიკა: ${vet.clinic}` : "",
        `ტელ: ${vet.phone}`,
        vet.address ? `მისამართი: ${vet.address}` : "",
      ]
        .filter(Boolean)
        .join("   ·   ");
      ctx.font = `500 17px ${SANS}`;
      const detailLines = wrapText(ctx, vetDetails, CONTENT_W - 48);
      const noteLines = vet.notes ? wrapText(ctx, vet.notes, CONTENT_W - 48) : [];
      const h = 58 + detailLines.length * 26 + (noteLines.length ? noteLines.length * 24 + 8 : 0);
      ensureSpace(h + 12);

      ctx.fillStyle = CARD_BG;
      roundRect(ctx, MARGIN, y, CONTENT_W, h, 10);
      ctx.fill();
      ctx.strokeStyle = BORDER;
      ctx.stroke();

      ctx.fillStyle = INK;
      ctx.font = `700 20px ${HEADING}`;
      ctx.fillText(vet.name, MARGIN + 22, y + 34);

      let dy = y + 64;
      ctx.fillStyle = MUTED;
      ctx.font = `500 17px ${SANS}`;
      for (const line of detailLines) {
        ctx.fillText(line, MARGIN + 22, dy);
        dy += 26;
      }
      for (const line of noteLines) {
        ctx.fillText(line, MARGIN + 22, dy + 4);
        dy += 24;
      }
      y += h + 12;
    }
    y += 12;
  }

  // Section 3: Walk Log
  drawSectionTitle(
    "სეირნობების ისტორია",
    `${completedWalks.length} სეირნობა · ${totalKm.toFixed(2)} კმ`,
  );
  if (!completedWalks.length) {
    ensureSpace(72);
    ctx.fillStyle = CARD_BG;
    roundRect(ctx, MARGIN, y, CONTENT_W, 64, 10);
    ctx.fill();
    ctx.strokeStyle = BORDER;
    ctx.stroke();
    ctx.fillStyle = MUTED;
    ctx.font = `500 18px ${SANS}`;
    ctx.fillText("დასრულებული სეირნობები ჯერ არ არის შენახული.", MARGIN + 22, y + 39);
    y += 88;
  } else {
    const recentWalks = completedWalks.slice(0, 14);
    for (const walk of recentWalks) {
      ensureSpace(58);
      ctx.fillStyle = CARD_BG;
      roundRect(ctx, MARGIN, y, CONTENT_W, 48, 8);
      ctx.fill();
      ctx.strokeStyle = BORDER;
      ctx.stroke();

      const mins = Math.max(
        0,
        Math.round((Date.parse(walk.ended_at!) - Date.parse(walk.started_at)) / 60_000),
      );
      ctx.fillStyle = INK;
      ctx.font = `600 18px ${SANS}`;
      ctx.fillText(formatDate(walk.started_at, true), MARGIN + 20, y + 30);

      const summary = `${(walk.distance_m / 1000).toFixed(2)} კმ · ${mins} წთ`;
      ctx.fillStyle = MUTED;
      ctx.fillText(summary, MARGIN + 340, y + 30);

      const coinsLabel = `+${walk.paw_coins} PawCoins`;
      ctx.fillStyle = ORANGE;
      ctx.font = `700 18px ${SANS}`;
      const cw = ctx.measureText(coinsLabel).width;
      ctx.fillText(coinsLabel, PAGE_W - MARGIN - 20 - cw, y + 30);
      y += 56;
    }
    y += 12;
  }

  // Section 4: Memories summary
  drawSectionTitle("მოგონებები", `${data.memories.length} ფოტო-ჩანაწერი`);
  if (!data.memories.length) {
    ensureSpace(72);
    ctx.fillStyle = CARD_BG;
    roundRect(ctx, MARGIN, y, CONTENT_W, 64, 10);
    ctx.fill();
    ctx.strokeStyle = BORDER;
    ctx.stroke();
    ctx.fillStyle = MUTED;
    ctx.font = `500 18px ${SANS}`;
    ctx.fillText("მოგონებები ჯერ არ არის დამატებული.", MARGIN + 22, y + 39);
    y += 80;
  } else {
    for (const mem of data.memories.slice(0, 12)) {
      ensureSpace(50);
      ctx.fillStyle = INK;
      ctx.font = `600 18px ${SANS}`;
      ctx.fillText(`• ${formatDate(mem.taken_on, true)}`, MARGIN + 8, y + 26);
      ctx.fillStyle = MUTED;
      ctx.font = `500 18px ${SANS}`;
      const cap = wrapText(ctx, mem.caption, CONTENT_W - 260)[0] || "";
      ctx.fillText(cap, MARGIN + 230, y + 26);
      y += 38;
    }
  }

  // Footer on every page + assemble multi-page PDF
  const pdf = new jsPDF({
    orientation: "portrait",
    unit: "mm",
    format: "a4",
  });

  pages.forEach((canvas, idx) => {
    const pctx = canvas.getContext("2d")!;
    pctx.fillStyle = BORDER;
    pctx.fillRect(MARGIN, PAGE_H - 68, CONTENT_W, 1.5);
    pctx.fillStyle = MUTED;
    pctx.font = `500 16px ${SANS}`;
    pctx.fillText(
      `PetLog · ${pet.name}-ს ოფიციალური ციფრული პასპორტი`,
      MARGIN,
      PAGE_H - 38,
    );
    const pgLabel = `გვერდი ${idx + 1} / ${pages.length}`;
    const pw = pctx.measureText(pgLabel).width;
    pctx.fillText(pgLabel, PAGE_W - MARGIN - pw, PAGE_H - 38);

    if (idx > 0) pdf.addPage();
    const imgData = canvas.toDataURL("image/jpeg", 0.94);
    pdf.addImage(imgData, "JPEG", 0, 0, 210, 297, undefined, "FAST");
  });

  const safeName =
    pet.name.replace(/[/\\:*?"<>|]/g, "").trim().replace(/\s+/g, "-") || "pet";
  pdf.save(`${safeName}-passport-${today()}.pdf`);
}
