// Top failing rules (M2-16, docs/design/screens/health-report.md "Top failing rules table"): the
// pack's reject and strip rules that records fail, before and after, in the API's fixed order. The
// first 10 show; a toggle expands the rest. Plain names come from `healthReport.ruleName.*`.
import { useState } from "react";
import { formatNumber, WithCode } from "../../app/ui";
import { type MessageKey, useT } from "../../i18n";
import type { BatchHealth } from "../../lib/api";
import { StatusBadge } from "../StatusBadge";
import { Button } from "../ui/Button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../ui/Table";
import { ScrollHint } from "./ScrollHint";

const SHOWN = 10;

const NAMES: Record<string, MessageKey> = {
  "required-elements": "healthReport.ruleName.requiredElements",
  "forbidden-elements": "healthReport.ruleName.forbiddenElements",
  "max-adrline": "healthReport.ruleName.maxAdrline",
  "min-adrline": "healthReport.ruleName.minAdrline",
  "adrline-length": "healthReport.ruleName.adrlineLength",
  "no-duplication": "healthReport.ruleName.noDuplication",
  "max-length": "healthReport.ruleName.maxLength",
  charset: "healthReport.ruleName.charset",
  "placeholder-value": "healthReport.ruleName.placeholderValue",
  "country-in-town": "healthReport.ruleName.countryInTown",
  "town-is-postcode": "healthReport.ruleName.townIsPostcode",
  "address-in-name": "healthReport.ruleName.addressInName",
  "country-code-valid": "healthReport.ruleName.countryCodeValid",
  "address-required-when": "healthReport.ruleName.addressRequiredWhen",
  "building-number-in-street": "healthReport.ruleName.buildingNumberInStreet",
};

export function ruleNameKey(rule: { ruleId: string; check: string | null }): MessageKey {
  if (rule.ruleId === "ctry.missing") return "healthReport.rule.ctryMissing";
  if (rule.ruleId === "twnnm.missing") return "healthReport.rule.twnnmMissing";
  return (rule.check && NAMES[rule.check]) || "healthReport.ruleName.other";
}

export function TopRules({
  rules,
  pack,
  linkFor,
}: {
  rules: BatchHealth["topRules"];
  pack: string;
  linkFor: (filter: Record<string, string>) => string;
}) {
  const t = useT();
  const [all, setAll] = useState(false);
  const failing = rules.filter((r) => r.severity !== "warn" && (r.before > 0 || r.after > 0));
  const shown = all ? failing : failing.slice(0, SHOWN);

  const count = (rule: string, ruleId: string, n: number, side: "before" | "after") => {
    const text = formatNumber(n);
    const testId = `health-rule-${ruleId}-${side}`;
    if (n === 0) return <span data-testid={testId}>{text}</span>;
    return (
      <a
        data-testid={testId}
        href={linkFor({ ruleId, status: `${side}_fail` })}
        aria-label={t(
          side === "before"
            ? "healthReport.topRules.beforeLink"
            : "healthReport.topRules.afterLink",
          { rule, count: text },
        )}
        className="focus-ring inline-flex min-h-target items-center rounded-chip px-1 text-accent underline lg:min-h-6"
      >
        {text}
      </a>
    );
  };

  return (
    <section aria-labelledby="health-rules-title">
      <h2 id="health-rules-title" className="text-title font-semibold">
        {t("healthReport.topRules.title")}
      </h2>
      {failing.length === 0 ? (
        <p className="mt-3 flex items-center gap-2 text-body">
          <StatusBadge status="pass" />
          <WithCode text={t("healthReport.topRules.none", { pack })} />
        </p>
      ) : (
        <div className="mt-3">
          <ScrollHint>
            <Table caption={t("healthReport.topRules.caption", { pack })}>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("healthReport.rule.rule")}</TableHead>
                  <TableHead>{t("healthReport.rule.severity")}</TableHead>
                  <TableHead numeric>{t("healthReport.topRules.before")}</TableHead>
                  <TableHead numeric>{t("healthReport.topRules.after")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {shown.map((r) => {
                  const name = t(ruleNameKey(r));
                  return (
                    <TableRow key={r.ruleId} data-testid={`health-rule-${r.ruleId}`}>
                      <TableCell>
                        <span className="block">{name}</span>
                        <code className="font-code block text-fg-muted">{r.ruleId}</code>
                        {/* "View records" sits under the rule, not in a fifth column, so the table
                          fits its 5/12 column at 1440 (ui-reviewer round 2). */}
                        <a
                          href={linkFor({ ruleId: r.ruleId })}
                          aria-label={t("healthReport.topRules.viewRecordsNamed", {
                            rule: name,
                            ruleId: r.ruleId,
                          })}
                          className="focus-ring inline-flex min-h-target items-center rounded-chip text-accent underline lg:min-h-6"
                        >
                          {t("healthReport.rule.viewRecords")}
                        </a>
                      </TableCell>
                      <TableCell>
                        {r.severity === "strip" ? (
                          <StatusBadge
                            status="fail"
                            label={t("healthReport.topRules.severityStrip")}
                            description={t("healthReport.topRules.severityStripDescription", {
                              pack,
                            })}
                          />
                        ) : (
                          <StatusBadge
                            status="fail"
                            label={t("healthReport.topRules.severityReject")}
                          />
                        )}
                      </TableCell>
                      <TableCell numeric>{count(name, r.ruleId, r.before, "before")}</TableCell>
                      <TableCell numeric>{count(name, r.ruleId, r.after, "after")}</TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </ScrollHint>
          {failing.length > SHOWN ? (
            <Button
              variant="ghost"
              className="mt-2"
              data-testid="health-rules-toggle"
              aria-expanded={all}
              onClick={() => setAll((v) => !v)}
            >
              {all
                ? t("healthReport.topRules.showFewer")
                : t("healthReport.topRules.showAll", { count: failing.length })}
            </Button>
          ) : null}
        </div>
      )}
      <p className="mt-2 text-dense text-fg-muted">{t("healthReport.topRules.warnNote")}</p>
    </section>
  );
}
