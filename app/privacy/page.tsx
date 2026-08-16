import type { Metadata } from "next";
import LegalShell from "../legal-shell";

export const metadata: Metadata = {
  title: "Privacy Policy | ReWash Club",
  description:
    "Privacy policy for ReWash Club and Kidd's ProWash service communications.",
};

export default function Privacy() {
  return (
    <LegalShell
      kicker="YOUR PRIVACY"
      title="Privacy Policy"
      summary="ReWash Club helps service businesses manage customer plans and communications. This policy explains what information we collect, how we use it, and the choices available to you."
    >
      <section className="legal-section">
        <h2>Who this policy covers</h2>
        <p>
          This Privacy Policy applies to ReWash Club, a service-plan management
          platform, and to customer communications sent through the platform by
          participating service providers. For the Kidd’s ProWash messaging
          program, Kidd’s ProWash is the sender and ReWash Club provides the
          technology used to manage those communications.
        </p>
      </section>
      <section className="legal-section">
        <h2>Information we collect</h2>
        <p>
          We may collect information you provide directly, including your name,
          email address, mobile number, service address, property details,
          service-plan information, agreement acceptance, communication
          preferences, service photos, support requests, and messages exchanged
          with your service provider.
        </p>
        <p>
          We may also collect limited technical information such as browser
          type, device information, authentication events, and usage data needed
          to secure and operate the service.
        </p>
      </section>
      <section className="legal-section">
        <h2>How we use information</h2>
        <ul>
          <li>
            Provide and secure your member portal and service-plan records.
          </li>
          <li>Schedule and document service visits.</li>
          <li>
            Send requested account, appointment, technician-arrival,
            work-status, and support communications.
          </li>
          <li>Maintain customer service history and respond to requests.</li>
          <li>
            Improve reliability, prevent misuse, and meet legal obligations.
          </li>
        </ul>
      </section>
      <section className="legal-section">
        <h2>Mobile information and SMS privacy</h2>
        <div className="legal-callout">
          <p>
            <strong>
              We do not share, sell, or otherwise provide your mobile phone
              number or messaging consent information to any third parties or
              affiliates for marketing or promotional purposes.
            </strong>
          </p>
        </div>
        <p>
          Mobile information may be shared only with service providers that help
          us deliver messages or operate the platform, and only as needed to
          provide those services. Those providers may not use the information
          for their own marketing. Text-message frequency varies based on
          scheduled services and customer activity. Message and data rates may
          apply.
        </p>
      </section>
      <section className="legal-section">
        <h2>Your choices</h2>
        <p>
          You may reply <strong>STOP</strong> to any text to opt out. Reply{" "}
          <strong>HELP</strong> for help. You may also contact us to update your
          preferences, request access to your information, correct inaccurate
          information, or request deletion where applicable. Opting out of texts
          does not prevent essential email or portal notices when otherwise
          permitted.
        </p>
      </section>
      <section className="legal-section">
        <h2>Data retention and security</h2>
        <p>
          We retain information for as long as reasonably necessary to provide
          services, maintain business and compliance records, resolve disputes,
          and protect the platform. We use administrative, technical, and
          organizational safeguards designed to protect information, but no
          system can guarantee absolute security.
        </p>
      </section>
      <section className="legal-section">
        <h2>Contact us</h2>
        <p>
          Questions or privacy requests can be sent to{" "}
          <a href="mailto:support@rewashclub.com">support@rewashclub.com</a>.
          For Kidd’s ProWash service communications, call or text{" "}
          <a href="tel:+17069694729">706-969-4729</a>.
        </p>
      </section>
    </LegalShell>
  );
}
