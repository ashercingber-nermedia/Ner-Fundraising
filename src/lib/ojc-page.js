// Organizations whose OJC gifts are taken on OJC's own donation page, until OJC gives us the live API login.
// The link is on OJC's portal under "Direct Links". Once org.ojc_enabled is on, donors pay on our form instead
// and this link is ignored. Gifts made on OJC's page are not recorded here: add them by hand in the admin.
const PAGES = {
  // Khal Prospect Heights Inc., for Keren Zichron Atara
  "313735df-0c3e-49e0-9f69-93d08da4a696": { url: "https://secure.ojccardpaymentsite.org/MQAAADYAAAA1AAAAMAAAADUAAAA=", payee: "Khal Prospect Heights Inc" },
};
export const ojcPage = (org) => (org.ojc_enabled ? null : PAGES[org.id] || null);
