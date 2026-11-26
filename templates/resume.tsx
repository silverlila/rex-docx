import { Fragment } from "react";
import { Document, Paragraph, Section, Tab, TextRun } from "@react-docx/core";

// Everything that changes from one résumé to the next lives here.
const resume = {
  name: "Sam Okafor",
  title: "Senior Product Designer",
  contact: ["Chicago, IL", "sam.okafor@example.com", "(312) 555-0193", "samokafor.example"],
  summary:
    "Product designer with nine years of experience shaping web and mobile products from first sketch to shipped release. Happiest working closely with engineers on small teams, and with the people who use the product.",
  experience: [
    {
      role: "Senior Product Designer",
      company: "Fieldnote",
      dates: "2022 – present",
      points: [
        "Led the redesign of the mobile app's capture flow, cutting the time to a first note from 40 to 12 seconds.",
        "Built and maintain the design system used by four product teams.",
        "Run monthly sessions with customers and turn what we learn into the next quarter's work.",
      ],
    },
    {
      role: "Product Designer",
      company: "Brightline Health",
      dates: "2018 – 2022",
      points: [
        "Designed the patient scheduling tool, now used by 300 clinics.",
        "Introduced usability testing to the release process.",
      ],
    },
    {
      role: "Designer",
      company: "Kettle & Co.",
      dates: "2016 – 2018",
      points: ["Designed websites and brand identities for small businesses across the Midwest."],
    },
  ],
  education: [{ degree: "B.F.A. Graphic Design", school: "School of the Art Institute of Chicago", dates: "2012 – 2016" }],
  skills: ["Interaction design", "Prototyping", "Design systems", "User research", "Figma", "HTML and CSS"],
};

// The look: one teal accent, headings with a rule beneath.
const FONT = "Helvetica Neue";
const INK = "111827";
const ACCENT = "0F766E";
const MUTED = "6B7280";

/** Letter page (12240 twips wide) with 0.75in (1080 twip) margins: 10080 twips of text width. */
const MARGIN = 1080;
const WIDTH = 12240 - 2 * MARGIN;

/** A run in the résumé's font. Sizes are half-points. */
function T({ text, size = 20, bold = false, color = INK, spacing }: { text: string; size?: number; bold?: boolean; color?: string; spacing?: number }) {
  return <TextRun text={text} font={FONT} size={size} bold={bold} color={color} characterSpacing={spacing} />;
}

function Heading({ text }: { text: string }) {
  return (
    <Paragraph
      spacing={{ before: 360, after: 160 }}
      border={{ bottom: { style: "single", size: 6, color: ACCENT, space: 4 } }}
    >
      <T text={text.toUpperCase()} size={17} bold={true} color={ACCENT} spacing={40} />
    </Paragraph>
  );
}

/** A bold title on the left and its dates against the right margin. */
function Entry({ title, detail, dates }: { title: string; detail: string; dates: string }) {
  return (
    <Paragraph spacing={{ before: 120, after: 60 }} tabStops={[{ type: "right", position: WIDTH }]}>
      <T text={title} bold={true} />
      <T text={`  ·  ${detail}`} color={MUTED} />
      <Tab />
      <T text={dates} size={18} color={MUTED} />
    </Paragraph>
  );
}

function Point({ text }: { text: string }) {
  return (
    <Paragraph spacing={{ after: 40 }} indent={{ left: 300, hanging: 220 }}>
      <T text="•" color={ACCENT} />
      <Tab />
      <T text={text} />
    </Paragraph>
  );
}

export default function Resume() {
  return (
    <Document>
      <Section properties={{ page: { margin: { top: MARGIN, right: MARGIN, bottom: MARGIN, left: MARGIN } } }}>
        <Paragraph>
          <T text={resume.name} size={44} bold={true} />
        </Paragraph>
        <Paragraph spacing={{ after: 80 }}>
          <T text={resume.title} size={24} color={ACCENT} />
        </Paragraph>
        <Paragraph>
          <T text={resume.contact.join("  ·  ")} size={18} color={MUTED} />
        </Paragraph>

        <Heading text="Profile" />
        <Paragraph spacing={{ line: 300 }}>
          <T text={resume.summary} />
        </Paragraph>

        <Heading text="Experience" />
        {resume.experience.map((job) => (
          <Fragment key={`${job.company} ${job.dates}`}>
            <Entry title={job.role} detail={job.company} dates={job.dates} />
            {job.points.map((point) => (
              <Point key={point} text={point} />
            ))}
          </Fragment>
        ))}

        <Heading text="Education" />
        {resume.education.map((school) => (
          <Entry key={school.degree} title={school.degree} detail={school.school} dates={school.dates} />
        ))}

        <Heading text="Skills" />
        <Paragraph>
          <T text={resume.skills.join("   ·   ")} />
        </Paragraph>
      </Section>
    </Document>
  );
}
