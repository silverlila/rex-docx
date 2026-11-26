import { Document, Paragraph, Section, TextRun } from "@react-docx/core";

// Everything that changes from one letter to the next lives here.
const letter = {
  from: {
    name: "Jordan Avery",
    lines: ["27 Linden Avenue", "Boston, MA 02116", "jordan.avery@example.com  ·  (617) 555-0148"],
  },
  date: "November 26, 2026",
  to: ["Priya Raman", "Head of Partnerships", "Northwind Outfitters", "400 Market Street", "San Francisco, CA 94105"],
  subject: "A partnership for the spring collection",
  greeting: "Dear Ms. Raman,",
  body: [
    "Thank you for taking the time to meet last week. I left our conversation convinced that our two teams could build something good together, and I wanted to put the outline of it in writing.",
    "We propose a limited spring collection of six pieces, designed by our studio and made and sold by Northwind. We would deliver final designs by the end of January, in time for your February production run, and share the launch campaign between our two audiences.",
    "I have attached a one-page summary of the schedule and the terms we discussed. I would be glad to walk your team through it at any time that suits you.",
  ],
  closing: "Kind regards,",
};

// The look: one teal accent over plain, generous type.
const FONT = "Helvetica Neue";
const INK = "111827";
const ACCENT = "0F766E";
const MUTED = "6B7280";

/** Letter page with 1in (1440 twip) margins. */
const MARGIN = 1440;

/** A run in the letter's font. Sizes are half-points. */
function T({ text, size = 21, bold = false, color = INK }: { text: string; size?: number; bold?: boolean; color?: string }) {
  return <TextRun text={text} font={FONT} size={size} bold={bold} color={color} />;
}

function Line({ text, after = 0, color }: { text: string; after?: number; color?: string }) {
  return (
    <Paragraph spacing={{ after }}>
      <T text={text} color={color} />
    </Paragraph>
  );
}

export default function Letter() {
  return (
    <Document>
      <Section properties={{ page: { margin: { top: MARGIN, right: MARGIN, bottom: MARGIN, left: MARGIN } } }}>
        {/* The letterhead */}
        <Paragraph spacing={{ after: 60 }}>
          <T text={letter.from.name} size={36} bold={true} />
        </Paragraph>
        <Paragraph
          spacing={{ after: 480 }}
          border={{ bottom: { style: "single", size: 12, color: ACCENT, space: 8 } }}
        >
          <T text={letter.from.lines.join("  ·  ")} size={17} color={MUTED} />
        </Paragraph>

        <Line text={letter.date} after={360} color={MUTED} />

        {letter.to.map((line, index) => (
          <Line key={line} text={line} after={index === letter.to.length - 1 ? 360 : 0} />
        ))}

        <Paragraph spacing={{ after: 280 }}>
          <T text={letter.subject} bold={true} color={ACCENT} />
        </Paragraph>

        <Line text={letter.greeting} after={200} />
        {letter.body.map((paragraph) => (
          <Paragraph key={paragraph} spacing={{ after: 200, line: 300 }}>
            <T text={paragraph} />
          </Paragraph>
        ))}

        <Line text={letter.closing} after={720} />
        <Paragraph>
          <T text={letter.from.name} bold={true} />
        </Paragraph>
      </Section>
    </Document>
  );
}
