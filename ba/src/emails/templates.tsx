import * as React from "react";
import {
  Body,
  Button,
  Container,
  Head,
  Heading,
  Hr,
  Html,
  Preview,
  Section,
  Text
} from "@react-email/components";

interface BaseEmailProps {
  previewText: string;
  heading: string;
  bodyLines: string[];
  ctaLabel?: string;
  ctaUrl?: string;
}

export function EosTransactionalEmail({
  previewText,
  heading,
  bodyLines,
  ctaLabel,
  ctaUrl
}: BaseEmailProps) {
  return (
    <Html>
      <Head />
      <Preview>{previewText}</Preview>
      <Body style={{ backgroundColor: "#F6F8FB", fontFamily: "Inter, Arial, sans-serif", padding: "24px 0" }}>
        <Container
          style={{
            backgroundColor: "#FFFFFF",
            border: "1px solid #E2E8F0",
            borderRadius: "6px",
            maxWidth: "560px",
            margin: "0 auto",
            padding: "28px"
          }}
        >
          <Text style={{ color: "#087E82", fontSize: "12px", fontWeight: 700, letterSpacing: "0.06em", margin: "0 0 8px" }}>
            ESPERANCE OPERATING SYSTEM
          </Text>
          <Heading style={{ color: "#142D46", fontSize: "20px", fontWeight: 600, margin: "0 0 16px" }}>
            {heading}
          </Heading>
          <Section>
            {bodyLines.map((line, i) => (
              <Text key={i} style={{ color: "#0F172A", fontSize: "14px", lineHeight: "22px", margin: "0 0 12px" }}>
                {line}
              </Text>
            ))}
          </Section>
          {ctaLabel && ctaUrl ? (
            <Section style={{ marginTop: "20px", marginBottom: "20px" }}>
              <Button
                href={ctaUrl}
                style={{
                  backgroundColor: "#087E82",
                  color: "#FFFFFF",
                  fontSize: "14px",
                  fontWeight: 600,
                  padding: "10px 18px",
                  borderRadius: "4px",
                  textDecoration: "none"
                }}
              >
                {ctaLabel}
              </Button>
            </Section>
          ) : null}
          <Hr style={{ borderColor: "#E2E8F0", margin: "20px 0" }} />
          <Text style={{ color: "#64748B", fontSize: "12px", lineHeight: "18px", margin: 0 }}>
            Esperance Tech Pvt. Ltd. — Internal Operating System. Do not forward confidential notifications externally.
          </Text>
        </Container>
      </Body>
    </Html>
  );
}
