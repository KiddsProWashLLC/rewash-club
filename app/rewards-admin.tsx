"use client";
import { memberRewards } from "./reward-defaults";
import { Icon } from "./theme/icons";
import { Card, Empty, StatusPill } from "./theme/ui";

export default function RewardsAdmin({
  member,
  membership,
  referrals,
  referralForm,
  setReferralForm,
  recording,
  submit,
  verify,
  templateRewards = [],
}: any) {
  const rewards = memberRewards(templateRewards);
  return (
    <div className="ds-grid-2">
      <Card title="Member perks">
        <div className="ds-list">
          {rewards.map((reward: string, index: number) => (
            <div className="ds-item" key={`${reward}-${index}`}>
              <span className="ds-icon-tile">
                <Icon name="gift" size={18} />
              </span>
              <div className="ds-item-body">
                <b>{reward}</b>
                <small>
                  {index === 0
                    ? member.birth_month
                      ? `Birthday month: ${new Date(2026, member.birth_month - 1).toLocaleDateString("en-US", { month: "long" })}`
                      : "Birthday month not set"
                    : "Included with every active membership"}
                </small>
              </div>
            </div>
          ))}
        </div>
      </Card>
      <Card title="Referrals" meta={`${membership?.free_months_earned || 0} free months earned`}>
        <form className="ds-card-body ds-inline-form" onSubmit={submit}>
          <label className="ds-field">
            Referred customer name
            <input
              required
              value={referralForm.name}
              onChange={(e) =>
                setReferralForm({ ...referralForm, name: e.target.value })
              }
            />
          </label>
          <label className="ds-field">
            Email <small>Optional</small>
            <input
              type="email"
              value={referralForm.email}
              onChange={(e) =>
                setReferralForm({ ...referralForm, email: e.target.value })
              }
            />
          </label>
          <button className="ds-btn ds-btn-primary" disabled={recording}>
            {recording ? "Recording…" : "Record verified referral"}
          </button>
        </form>
        {referrals.length ? (
          <div className="ds-list" style={{ borderTop: "1px solid var(--ds-line-soft)" }}>
            {referrals.map((r: any) => (
              <div className="ds-item" key={r.id}>
                <div className="ds-item-body">
                  <b>{r.referred_name}</b>
                  <small>
                    {r.referred_email || "No email"}
                    {r.referred_phone ? ` · ${r.referred_phone}` : ""} ·{" "}
                    {r.source === "link" ? "From referral link" : "Added by staff"} ·{" "}
                    {r.reward_months || 1} free month
                  </small>
                </div>
                {r.status === "verified" ? (
                  <StatusPill status="verified" label="Verified" tone="ok" />
                ) : (
                  <button className="ds-btn ds-btn-sm ds-btn-primary" onClick={() => verify(r.id)}>
                    Verify and award free month
                  </button>
                )}
              </div>
            ))}
          </div>
        ) : (
          <Empty>No referrals yet.</Empty>
        )}
      </Card>
    </div>
  );
}
