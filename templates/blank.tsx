import { Document, Paragraph, Section, TextRun } from "@react-docx/core";

const FONT = "Helvetica Neue";

/** Letter page with 1in (1440 twip) margins. */
const MARGIN = 1440;

export default function Untitled() {
  return (
    <Document>
      <Section properties={{ page: { margin: { top: MARGIN, right: MARGIN, bottom: MARGIN, left: MARGIN } } }}>
        <Paragraph spacing={{ after: 240 }}>
          <TextRun text="Untitled" font={FONT} size={40} bold={true} />
        </Paragraph>
        <Paragraph>
          <TextRun text="Start writing here." font={FONT} size={22} />
        </Paragraph>
      </Section>
    </Document>
  );
}
