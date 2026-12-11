import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.57.4";
import {
  closeSubaccount,
  fetchSubaccount,
  setSubaccountStatus,
} from "../_shared/twilio-accounts.ts";
import { textingAccountLabel } from "../_shared/twilio-account-plan.mjs";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  });

const PROTECTED_SLUG = "kidds-prowash";

async function findUserByEmail(admin: any, email: string) {
  for (let page = 1; page <= 50; page++) {
    const { data, error } = await admin.auth.admin.listUsers({
      page,
      perPage: 1000,
    });
    if (error) return null;
    const users = data?.users || [];
    const match = users.find(
      (u: any) => (u.email || "").toLowerCase() === email,
    );
    if (match) return match;
    if (users.length < 1000) return null;
  }
  return null;
}

async function textingSummary(row: any) {
  let twilioStatus: string | null = null;
  if (row?.account_sid && !row.uses_main_account && !row.closed_at) {
    try {
      twilioStatus = (await fetchSubaccount(row.account_sid, true)).status;
    } catch {
      twilioStatus = "unknown";
    }
  }
  const { state, label } = textingAccountLabel(row, twilioStatus);
  return {
    state,
    label,
    account_sid: row?.uses_main_account ? null : row?.account_sid || null,
    paused_reason: row?.paused_reason || null,
    paused_at: row?.paused_at || null,
    can_pause: Boolean(row) && !row?.closed_at && !row?.texting_paused,
    can_resume: Boolean(row?.texting_paused) && !row?.closed_at,
  };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const auth = req.headers.get("Authorization") || "";
    const admin = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );
    const token = auth.replace("Bearer ", "");
    const {
      data: { user },
      error: userError,
    } = await admin.auth.getUser(token);
    if (
      userError ||
      !user ||
      user.app_metadata?.platform_role !== "owner" ||
      user.email?.toLowerCase() !== "kiddsprowash@gmail.com"
    )
      return json(
        { error: "Kidd’s ProWash platform-owner access required." },
        403,
      );
    const body = await req.json();
    const origin = String(body.origin || "").replace(/\/$/, "");
    const sendPasswordSetup = async (email: string, companyName: string) => {
      const { data: link, error: linkError } =
        await admin.auth.admin.generateLink({
          type: "recovery",
          email,
          options: { redirectTo: `${origin}/set-password?admin=1` },
        });
      if (linkError || !link.properties?.action_link)
        throw new Error(
          linkError?.message || "Password setup link could not be created.",
        );
      const resendKey = Deno.env.get("RESEND_API_KEY");
      if (!resendKey) throw new Error("Email delivery is not configured.");
      const response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${resendKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          from:
            Deno.env.get("RESEND_FROM_EMAIL") ||
            Deno.env.get("VISIT_EMAIL_FROM") ||
            "ReWash Club <info@kiddsprowash.com>",
          to: [email],
          subject: `Create your ${companyName} admin password`,
          html: `<div style="font-family:Arial,sans-serif;max-width:600px;margin:auto;color:#12303a"><h1>Your ReWash workspace is ready</h1><p>Create your password once, then use your email and password for future admin sign-ins.</p><p><a href="${link.properties.action_link}" style="display:inline-block;background:#0797b4;color:white;text-decoration:none;padding:15px 24px;border-radius:12px;font-weight:700">Create admin password</a></p><p>${companyName} · Powered by ReWash Club</p></div>`,
        }),
      });
      if (!response.ok)
        throw new Error(`Email provider error: ${await response.text()}`);
    };

    if (body.action === "pilot_statuses") {
      const [
        { data: organizations, error: organizationsError },
        { data: owners, error: ownersError },
      ] = await Promise.all([
        admin
          .from("organizations")
          .select(
            "id,name,slug,program_name,subscription_status,support_email,created_at,onboarding_steps,onboarding_completed_at",
          )
          .order("created_at"),
        admin
          .from("organization_users")
          .select("organization_id,auth_user_id,created_at")
          .eq("role", "owner"),
      ]);
      // Each company's Twilio account (its own subaccount, or the main
      // account for companies set up before subaccounts). Missing table =
      // the subaccount SQL hasn't been run yet; show nothing.
      const { data: twilioRows } = await admin
        .from("organization_twilio_accounts")
        .select("organization_id,account_sid,uses_main_account,texting_paused,paused_reason,paused_at,closed_at");
      const twilioByOrganization = new Map(
        (twilioRows || []).map((row: any) => [row.organization_id, row]),
      );
      if (organizationsError || ownersError)
        return json({ error: "Pilot status could not be loaded." }, 400);
      const ownerByOrganization = new Map(
        (owners || []).map((row: any) => [row.organization_id, row]),
      );
      const companies = await Promise.all(
        (organizations || []).map(async (org: any) => {
          const owner: any = ownerByOrganization.get(org.id);
          let lastSignInAt: string | null = null;
          if (owner?.auth_user_id) {
            const { data: authUser } = await admin.auth.admin.getUserById(
              owner.auth_user_id,
            );
            lastSignInAt = authUser.user?.last_sign_in_at || null;
          }
          const steps =
            org.onboarding_steps && typeof org.onboarding_steps === "object"
              ? org.onboarding_steps
              : {};
          const setupStarted = Object.values(steps).some(Boolean);
          const status = org.onboarding_completed_at
            ? "ready"
            : setupStarted
              ? "setup_started"
              : lastSignInAt
                ? "signed_in"
                : "invited";
          return {
            id: org.id,
            name: org.name,
            slug: org.slug,
            program_name: org.program_name,
            subscription_status: org.subscription_status,
            support_email: org.support_email,
            created_at: org.created_at,
            pilot_status: status,
            last_sign_in_at: lastSignInAt,
            texting: await textingSummary(twilioByOrganization.get(org.id) || null),
          };
        }),
      );
      return json({ companies });
    }

    if (body.action === "texting_pause" || body.action === "texting_resume") {
      // Stops (or restarts) all texting for one company. For a company on
      // its own subaccount this also suspends it at Twilio, so nothing can
      // go out even by mistake. The main account is never suspended.
      const organizationId = String(body.organization_id || "");
      const pause = body.action === "texting_pause";
      const { data: row, error: rowError } = await admin
        .from("organization_twilio_accounts")
        .select("organization_id,account_sid,uses_main_account,closed_at")
        .eq("organization_id", organizationId)
        .maybeSingle();
      if (rowError)
        return json({ error: "Run the Twilio subaccount SQL first." }, 400);
      if (!row)
        return json({ error: "This company hasn't set up texting yet." }, 400);
      if (row.closed_at)
        return json({ error: "This company's texting account is closed." }, 400);
      if (row.account_sid && !row.uses_main_account) {
        try {
          await setSubaccountStatus(row.account_sid, pause ? "suspended" : "active");
        } catch (error) {
          return json(
            {
              error: `Twilio didn't accept the change: ${error instanceof Error ? error.message : "unknown error"}`,
            },
            502,
          );
        }
      }
      const now = new Date().toISOString();
      const { error } = await admin
        .from("organization_twilio_accounts")
        .update({
          texting_paused: pause,
          paused_reason: pause ? String(body.reason || "").slice(0, 300) || null : null,
          paused_at: pause ? now : null,
          updated_at: now,
        })
        .eq("organization_id", organizationId);
      if (error) return json({ error: error.message }, 400);
      await admin.from("messaging_audit_events").insert({
        organization_id: organizationId,
        actor_auth_user_id: user.id,
        event_type: pause ? "texting_paused_by_platform" : "texting_resumed_by_platform",
        target_type: "organization",
        target_id: organizationId,
        metadata: { account_sid: row.account_sid || "main" },
      });
      return json({ ok: true });
    }

    if (body.action === "delete_company") {
      const organizationId = String(body.organization_id || "");
      const confirmationName = String(body.confirmation_name || "").trim();
      const { data: org, error: orgError } = await admin
        .from("organizations")
        .select("id,name,slug")
        .eq("id", organizationId)
        .single();
      if (orgError || !org)
        return json({ error: "Company workspace could not be found." }, 404);
      // Protect the platform company by its permanent URL slug as well as its
      // name, so renaming it never makes it deletable.
      if (
        org.slug === PROTECTED_SLUG ||
        org.name === "Kidd's ProWash" ||
        org.name === "Kidd’s ProWash"
      )
        return json(
          {
            error:
              "The Kidd’s ProWash workspace is protected and cannot be deleted.",
          },
          400,
        );
      if (confirmationName !== org.name)
        return json(
          { error: "Type the exact company name to confirm deletion." },
          400,
        );

      // Close the company's Twilio subaccount so its number is released and
      // stops billing. Never touches the main account.
      const { data: twilioRow } = await admin
        .from("organization_twilio_accounts")
        .select("account_sid,uses_main_account,closed_at")
        .eq("organization_id", org.id)
        .maybeSingle();
      if (twilioRow?.account_sid && !twilioRow.uses_main_account && !twilioRow.closed_at) {
        try {
          await closeSubaccount(twilioRow.account_sid);
        } catch (error) {
          return json(
            {
              error: `The company's Twilio account couldn't be closed, so nothing was deleted: ${error instanceof Error ? error.message : "unknown error"}`,
            },
            502,
          );
        }
      }

      const [
        { data: memberRows, error: memberError },
        { data: staffRows, error: staffError },
        { data: photoRows, error: photoError },
      ] = await Promise.all([
        admin
          .from("members")
          .select("id,auth_user_id")
          .eq("organization_id", org.id),
        admin
          .from("organization_users")
          .select("auth_user_id")
          .eq("organization_id", org.id),
        admin
          .from("photos")
          .select("storage_path,members!inner(organization_id)")
          .eq("members.organization_id", org.id),
      ]);
      if (memberError || staffError || photoError)
        return json(
          { error: "Company records could not be prepared for deletion." },
          400,
        );
      const paths = (photoRows || [])
        .map((row: any) => row.storage_path)
        .filter(Boolean);
      if (paths.length) {
        const { error: storageError } = await admin.storage
          .from("care-photos")
          .remove(paths);
        if (storageError)
          return json(
            {
              error:
                "Company photos could not be removed. No records were deleted.",
            },
            400,
          );
      }

      const { error: membersDeleteError } = await admin
        .from("members")
        .delete()
        .eq("organization_id", org.id);
      if (membersDeleteError)
        return json({ error: membersDeleteError.message }, 400);
      const { error: organizationDeleteError } = await admin
        .from("organizations")
        .delete()
        .eq("id", org.id);
      if (organizationDeleteError)
        return json({ error: organizationDeleteError.message }, 400);

      const authIds = [
        ...new Set(
          [
            ...(memberRows || []).map((row: any) => row.auth_user_id),
            ...(staffRows || []).map((row: any) => row.auth_user_id),
          ].filter(Boolean),
        ),
      ];
      for (const authUserId of authIds) {
        if (authUserId === user.id) continue;
        const [{ count: otherMembers }, { count: otherStaff }] =
          await Promise.all([
            admin
              .from("members")
              .select("id", { count: "exact", head: true })
              .eq("auth_user_id", authUserId),
            admin
              .from("organization_users")
              .select("organization_id", { count: "exact", head: true })
              .eq("auth_user_id", authUserId),
          ]);
        if ((otherMembers || 0) === 0 && (otherStaff || 0) === 0)
          await admin.auth.admin.deleteUser(authUserId);
      }
      return json({ company_name: org.name });
    }

    if (body.action === "switch_context") {
      const organizationId = String(body.organization_id || "");
      const { data: org, error: orgError } = await admin
        .from("organizations")
        .select("id,name,slug")
        .eq("id", organizationId)
        .single();
      if (orgError || !org)
        return json({ error: "Company workspace could not be found." }, 404);
      const appMetadata = {
        ...user.app_metadata,
        role: "admin",
        platform_role: "owner",
        organization_id: org.id,
      };
      const { error: metaError } = await admin.auth.admin.updateUserById(
        user.id,
        { app_metadata: appMetadata },
      );
      if (metaError)
        return json({ error: "Company context could not be selected." }, 400);
      return json({ organization: org });
    }

    if (body.action === "resend") {
      const organizationId = String(body.organization_id || "");
      const { data: org, error: orgError } = await admin
        .from("organizations")
        .select("id,name,support_email")
        .eq("id", organizationId)
        .single();
      if (orgError || !org)
        return json({ error: "Pilot company could not be found." }, 404);
      const ownerEmail = String(org.support_email || "")
        .trim()
        .toLowerCase();
      if (!ownerEmail)
        return json(
          { error: "This pilot company does not have an owner email." },
          400,
        );
      try {
        await sendPasswordSetup(ownerEmail, org.name);
      } catch (error) {
        return json(
          {
            error:
              error instanceof Error
                ? error.message
                : "Password setup email failed.",
          },
          400,
        );
      }
      return json({ owner_email: ownerEmail });
    }

    const name = String(body.name || "").trim(),
      ownerEmail = String(body.owner_email || "")
        .trim()
        .toLowerCase(),
      programName = String(body.program_name || "Service Plan").trim();
    const slug = String(body.slug || "")
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "");
    if (!name || !ownerEmail || slug.length < 3)
      return json(
        {
          error:
            "Company name, owner email, and a valid URL name are required.",
        },
        400,
      );
    const { data: org, error: orgError } = await admin
      .from("organizations")
      .insert({
        name,
        slug,
        program_name: programName,
        primary_color: body.primary_color || "#0797b4",
        accent_color: body.accent_color || "#ef4050",
        support_email: ownerEmail,
        subscription_status: "founding",
        subscription_plan: "pilot",
      })
      .select()
      .single();
    if (orgError)
      return json(
        {
          error:
            orgError.code === "23505"
              ? "That company URL is already in use."
              : orgError.message,
        },
        400,
      );
    const { error: templateError } = await admin
      .from("organization_templates")
      .insert({ organization_id: org.id });
    if (templateError) {
      await admin.from("organizations").delete().eq("id", org.id);
      return json({ error: templateError.message }, 400);
    }
    // The owner may already have a login (a past test, a member account, or a
    // company that was removed). Reuse it instead of failing, unless it already
    // runs another company, because an admin login works in one company.
    const rollback = async (createdUserId?: string) => {
      if (createdUserId) await admin.auth.admin.deleteUser(createdUserId);
      await admin.from("organizations").delete().eq("id", org.id);
    };
    let ownerUser: any = null;
    let createdUserId: string | undefined;
    const { data: invite, error: inviteError } =
      await admin.auth.admin.createUser({
        email: ownerEmail,
        email_confirm: true,
        password: `${crypto.randomUUID()}${crypto.randomUUID()}`,
        user_metadata: { company_name: name, organization_id: org.id },
      });
    if (invite?.user) {
      ownerUser = invite.user;
      createdUserId = invite.user.id;
    } else {
      ownerUser = await findUserByEmail(admin, ownerEmail);
      if (!ownerUser) {
        await rollback();
        return json(
          {
            error:
              inviteError?.message || "Owner invitation could not be created.",
          },
          400,
        );
      }
      if (ownerUser.app_metadata?.platform_role === "owner") {
        await rollback();
        return json(
          {
            error:
              "That email is your own ReWash Club owner login. Use the new company owner's email instead.",
          },
          400,
        );
      }
      const { data: staffRows } = await admin
        .from("organization_users")
        .select("organization_id, organizations(name)")
        .eq("auth_user_id", ownerUser.id)
        .neq("organization_id", org.id);
      if (staffRows && staffRows.length) {
        await rollback();
        const other = (staffRows[0] as any).organizations?.name || "another company";
        return json(
          {
            error: `${ownerEmail} already runs ${other} on ReWash Club. Use a different email for this company's owner.`,
          },
          400,
        );
      }
    }
    const { error: metaError } = await admin.auth.admin.updateUserById(
      ownerUser.id,
      {
        app_metadata: {
          ...(ownerUser.app_metadata || {}),
          role: "admin",
          organization_id: org.id,
        },
      },
    );
    const { error: staffError } = await admin
      .from("organization_users")
      .insert({
        organization_id: org.id,
        auth_user_id: ownerUser.id,
        role: "owner",
      });
    if (metaError || staffError) {
      await rollback(createdUserId);
      return json({ error: metaError?.message || staffError?.message }, 400);
    }
    // The workspace is ready even if the email fails; the console's
    // "Resend invite" button can send it again.
    let emailWarning = "";
    try {
      await sendPasswordSetup(ownerEmail, name);
    } catch (error) {
      emailWarning =
        error instanceof Error ? error.message : "Password setup email failed.";
    }
    return json({
      organization: org,
      owner_email: ownerEmail,
      existing_login: !createdUserId,
      email_warning: emailWarning,
      portal_url: `${origin}/portal/${slug}`,
    });
  } catch (error) {
    return json(
      { error: error instanceof Error ? error.message : "Unexpected error" },
      500,
    );
  }
});
