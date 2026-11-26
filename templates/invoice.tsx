import type { ReactNode } from "react";
import { Document, Footer, Paragraph, Section, Table, TableCell, TableRow, TextRun } from "@react-docx/core";

// Everything that changes from one invoice to the next lives here.
const invoice = {
  number: "INV-2026-0142",
  issued: "November 26, 2026",
  due: "December 26, 2026",
  from: {
    name: "Lumen & Co. Design Studio",
    lines: ["48 Alder Street, Suite 3", "Portland, OR 97205", "hello@lumenco.example"],
  },
  billTo: {
    name: "Harbor Lane Bakery",
    lines: ["Attn: Maya Ortiz", "112 Wharf Road", "Seattle, WA 98101"],
  },
  items: [
    { description: "Brand identity: logo, palette and type system", quantity: 1, rate: 2400 },
    { description: "Packaging design, three box sizes", quantity: 3, rate: 450 },
    { description: "Website landing page design", quantity: 1, rate: 1800 },
    { description: "Revision rounds", quantity: 4, rate: 120 },
  ],
  taxRate: 0.1,
  payment: ["Bank transfer to Lumen & Co.", "Account 0012 3456 7890", "Reference: the invoice number"],
  note: "Thank you for trusting us with your brand. It was a pleasure working with the Harbor Lane team.",
};

// The look: a charcoal band, one teal accent, striped rows.
const FONT = "Helvetica Neue";
const INK = "111827";
const ACCENT = "0F766E";
const MUTED = "6B7280";
const STRIPE = "F3F4F6";
const WHITE = "FFFFFF";

const money = (amount: number) =>
  amount.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2 });

const subtotal = invoice.items.reduce((sum, item) => sum + item.quantity * item.rate, 0);
const tax = subtotal * invoice.taxRate;
const total = subtotal + tax;

// Letter page (12240 twips wide) with 0.5in (720 twip) margins: 10800 twips of text width.
const MARGIN = 720;
const WIDTH = 12240 - 2 * MARGIN;
const ITEM_COLUMNS = [5610, 1040, 2075, 2075];

const NONE = { style: "none", size: 0, color: WHITE } as const;
const NO_BORDERS = { top: NONE, bottom: NONE, left: NONE, right: NONE, insideHorizontal: NONE, insideVertical: NONE };
const NO_CELL_BORDERS = { top: NONE, bottom: NONE, left: NONE, right: NONE };

/** A run in the invoice's font. Sizes are half-points. */
function T({ text, size = 19, bold = false, color = INK, spacing }: { text: string; size?: number; bold?: boolean; color?: string; spacing?: number }) {
  return <TextRun text={text} font={FONT} size={size} bold={bold} color={color} characterSpacing={spacing} />;
}

/** A small spaced-out caption above a value. */
function Label({ text, color = MUTED, align = "left" }: { text: string; color?: string; align?: "left" | "right" }) {
  return (
    <Paragraph alignment={align} spacing={{ after: 80 }}>
      <T text={text.toUpperCase()} size={14} bold={true} color={color} spacing={30} />
    </Paragraph>
  );
}

function Block({ width, fill, children, padding = 160 }: { width: number; fill?: string; children: ReactNode; padding?: number }) {
  return (
    <TableCell
      width={{ size: width, type: "dxa" }}
      shading={fill ? { fill } : undefined}
      borders={NO_CELL_BORDERS}
      margins={{ top: padding, bottom: padding, left: padding, right: padding }}
    >
      {children}
    </TableCell>
  );
}

function ItemCell({ width, text, align = "left", fill, bold = false, color = INK, span }: { width: number; text: string; align?: "left" | "right"; fill?: string; bold?: boolean; color?: string; span?: number }) {
  return (
    <TableCell
      width={{ size: width, type: "dxa" }}
      columnSpan={span}
      shading={fill ? { fill } : undefined}
      borders={NO_CELL_BORDERS}
      margins={{ top: 110, bottom: 110, left: 140, right: 140 }}
    >
      <Paragraph alignment={align}>
        <T text={text} bold={bold} color={color} />
      </Paragraph>
    </TableCell>
  );
}

function HeaderCell({ width, text, align = "left" }: { width: number; text: string; align?: "left" | "right" }) {
  return (
    <TableCell
      width={{ size: width, type: "dxa" }}
      borders={{ ...NO_CELL_BORDERS, bottom: { style: "single", size: 16, color: ACCENT } }}
      margins={{ top: 80, bottom: 80, left: 140, right: 140 }}
    >
      <Paragraph alignment={align}>
        <T text={text.toUpperCase()} size={14} bold={true} color={ACCENT} spacing={30} />
      </Paragraph>
    </TableCell>
  );
}

function TotalLine({ label, amount }: { label: string; amount: number }) {
  return (
    <TableRow>
      <ItemCell width={ITEM_COLUMNS[0] + ITEM_COLUMNS[1]} span={2} text="" />
      <ItemCell width={ITEM_COLUMNS[2]} text={label} align="right" color={MUTED} />
      <ItemCell width={ITEM_COLUMNS[3]} text={money(amount)} align="right" />
    </TableRow>
  );
}

export default function Invoice() {
  return (
    <Document>
      <Section properties={{ page: { margin: { top: MARGIN, right: MARGIN, bottom: MARGIN, left: MARGIN } } }}>
        {/* The band */}
        <Table width={{ size: WIDTH, type: "dxa" }} borders={NO_BORDERS}>
          <TableRow>
            <Block width={6230} fill={INK} padding={280}>
              <Paragraph>
                <T text={invoice.from.name} size={26} bold={true} color={WHITE} />
              </Paragraph>
              {invoice.from.lines.map((line) => (
                <Paragraph key={line}>
                  <T text={line} size={16} color="D1D5DB" />
                </Paragraph>
              ))}
            </Block>
            <Block width={4570} fill={INK} padding={280}>
              <Paragraph alignment="right">
                <T text="INVOICE" size={40} bold={true} color={WHITE} spacing={120} />
              </Paragraph>
              <Paragraph alignment="right">
                <T text={invoice.number} size={18} color="5EEAD4" />
              </Paragraph>
            </Block>
          </TableRow>
        </Table>

        <Paragraph spacing={{ after: 240 }} />

        {/* Who, when, how much */}
        <Table width={{ size: WIDTH, type: "dxa" }} borders={NO_BORDERS}>
          <TableRow>
            <Block width={4155}>
              <Label text="Billed to" />
              <Paragraph>
                <T text={invoice.billTo.name} size={22} bold={true} />
              </Paragraph>
              {invoice.billTo.lines.map((line) => (
                <Paragraph key={line}>
                  <T text={line} color={MUTED} />
                </Paragraph>
              ))}
            </Block>
            <Block width={3185}>
              <Label text="Issued" />
              <Paragraph spacing={{ after: 200 }}>
                <T text={invoice.issued} />
              </Paragraph>
              <Label text="Due" />
              <Paragraph>
                <T text={invoice.due} bold={true} />
              </Paragraph>
            </Block>
            <Block width={3460} fill={STRIPE}>
              <Label text="Amount due" color={ACCENT} align="right" />
              <Paragraph alignment="right">
                <T text={money(total)} size={40} bold={true} color={ACCENT} />
              </Paragraph>
              <Paragraph alignment="right">
                <T text={`by ${invoice.due}`} size={16} color={MUTED} />
              </Paragraph>
            </Block>
          </TableRow>
        </Table>

        <Paragraph spacing={{ after: 360 }} />

        {/* Line items, striped */}
        <Table width={{ size: WIDTH, type: "dxa" }} borders={NO_BORDERS}>
          <TableRow tableHeader={true}>
            <HeaderCell width={ITEM_COLUMNS[0]} text="Description" />
            <HeaderCell width={ITEM_COLUMNS[1]} text="Qty" align="right" />
            <HeaderCell width={ITEM_COLUMNS[2]} text="Rate" align="right" />
            <HeaderCell width={ITEM_COLUMNS[3]} text="Amount" align="right" />
          </TableRow>
          {invoice.items.map((item, index) => {
            const fill = index % 2 === 1 ? STRIPE : undefined;
            return (
              <TableRow key={item.description}>
                <ItemCell width={ITEM_COLUMNS[0]} text={item.description} fill={fill} />
                <ItemCell width={ITEM_COLUMNS[1]} text={String(item.quantity)} align="right" fill={fill} />
                <ItemCell width={ITEM_COLUMNS[2]} text={money(item.rate)} align="right" fill={fill} />
                <ItemCell width={ITEM_COLUMNS[3]} text={money(item.quantity * item.rate)} align="right" fill={fill} />
              </TableRow>
            );
          })}
          <TotalLine label="Subtotal" amount={subtotal} />
          <TotalLine label={`Tax (${Math.round(invoice.taxRate * 100)}%)`} amount={tax} />
          <TableRow>
            <ItemCell width={ITEM_COLUMNS[0] + ITEM_COLUMNS[1]} span={2} text="" />
            <ItemCell width={ITEM_COLUMNS[2]} text="TOTAL" align="right" bold={true} color={WHITE} fill={ACCENT} />
            <ItemCell width={ITEM_COLUMNS[3]} text={money(total)} align="right" bold={true} color={WHITE} fill={ACCENT} />
          </TableRow>
        </Table>

        <Paragraph spacing={{ after: 480 }} />

        {/* Payment and a note, side by side */}
        <Table width={{ size: WIDTH, type: "dxa" }} borders={NO_BORDERS}>
          <TableRow>
            <Block width={5400} padding={0}>
              <Label text="Payment" />
              {invoice.payment.map((line) => (
                <Paragraph key={line}>
                  <T text={line} />
                </Paragraph>
              ))}
            </Block>
            <Block width={5400} padding={0}>
              <Label text="Note" />
              <Paragraph>
                <T text={invoice.note} color={MUTED} />
              </Paragraph>
            </Block>
          </TableRow>
        </Table>

        <Footer>
          <Paragraph alignment="center">
            <T text={`${invoice.from.name}  ·  ${invoice.from.lines[2]}  ·  ${invoice.number}`} size={14} color={MUTED} />
          </Paragraph>
        </Footer>
      </Section>
    </Document>
  );
}
