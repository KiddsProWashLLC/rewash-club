"use client";
import { memberRewards } from "./reward-defaults";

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
    <article className="workspace-card">
      <div className="workspace-heading">
        <div>
          <p className="eyebrow">CARE REWARDS</p>
          <h2>Referrals & member perks</h2>
        </div>
      </div>
      <div className="admin-reward-perks">
        {rewards.map((reward: string, index: number) => (
          <span key={`${reward}-${index}`}>
            <b>
              {index === 0 ? "🎂" : "✨"} {reward}
            </b>
            <small>
              {index === 0
                ? member.birth_month
                  ? `Birthday month: ${new Date(2026, member.birth_month - 1).toLocaleDateString("en-US", { month: "long" })}`
                  : "Birthday month not set"
                : "Included with every active membership"}
            </small>
          </span>
        ))}
      </div>
      <form className="admin-referral-form" onSubmit={submit}>
        <input
          required
          placeholder="Referred customer name"
          value={referralForm.name}
          onChange={(e) =>
            setReferralForm({ ...referralForm, name: e.target.value })
          }
        />
        <input
          type="email"
          placeholder="Email (optional)"
          value={referralForm.email}
          onChange={(e) =>
            setReferralForm({ ...referralForm, email: e.target.value })
          }
        />
        <button className="primary" disabled={recording}>
          {recording ? "Recording…" : "+ Record verified referral"}
        </button>
      </form>
      <div className="reward-admin-total">
        <b>{membership?.free_months_earned || 0}</b>
        <span>FREE MONTHS EARNED</span>
      </div>
      {referrals.map((r: any) => (
        <div className="workspace-row" key={r.id}>
          <span>
            <b>{r.referred_name}</b>
            <small>
              {r.referred_email || "No email"}
              {r.referred_phone ? ` · ${r.referred_phone}` : ""} ·{" "}
              {r.source === "link" ? "From referral link" : "Added by staff"} ·{" "}
              {r.reward_months || 1} free month
            </small>
          </span>
          {r.status === "verified" ? (
            <em>verified</em>
          ) : (
            <button className="primary" onClick={() => verify(r.id)}>
              Verify &amp; award free month
            </button>
          )}
        </div>
      ))}
    </article>
  );
}
