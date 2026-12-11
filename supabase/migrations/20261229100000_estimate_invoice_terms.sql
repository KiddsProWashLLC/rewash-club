-- Terms on estimates and invoices, with company-wide defaults.
-- terms null on a document means "use the company default"; '' means none.
alter table public.estimates add column if not exists terms text;
alter table public.invoices add column if not exists terms text;
alter table public.organization_sales_settings add column if not exists estimate_terms text;
alter table public.organization_sales_settings add column if not exists invoice_terms text;
notify pgrst, 'reload schema';
