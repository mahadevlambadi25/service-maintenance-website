# Internal CRM — Staff Workflow

For staff who handle website inquiries. All times are America/Phoenix.

## 1. Where things are

Admin Panel → **CRM** opens these tabs. Each person sees only the tabs their CRM permissions allow, so a person who
handles only service requests does not see the Pipeline, for example.

| Tab | Contents | Needs |
|---|---|---|
| My work | Your open leads, unassigned leads you can pick up, your follow-ups for the next 7 days, your open deals (plus a team summary with *Reports*) | Any CRM permission |
| Leads | Your leads and unassigned leads in your area (all leads in the area with *Team-wide view*) | *Sales* and/or *Service requests* |
| Pipeline | Deals: board and list | *Sales* |
| Customers | Companies, Contacts, Properties | *Customer records* |
| Follow-ups | Scheduled tasks | *Follow-ups & activity* |
| Reports | Figures for your area; CSV downloads only with *Export* | *CRM reports* |
| Settings | Lost reasons and the unassigned-lead reminder | *CRM settings* |

Notifications open from the **Notifications** button in the top bar. Delivery history (email and the old Freshsales
records) is for administrators only, under Settings & Backups → Advanced.

**Getting CRM access:** a Platform Administrator opens Users & Roles → Edit user → **CRM access**, picks a preset
(Sales staff, Service coordinator or Team lead) or ticks individual permissions, and saves. Your role does not change.

## 2. How leads arrive

| Source | Team | Becomes an opportunity? |
|---|---|---|
| "Request a Proposal" form, sales or estimating service | Sales | Only when staff qualify it |
| "Request a Proposal" form, operations-type service | Operations | Only when staff qualify it |
| "Request a Proposal" form, "Not sure" | Review queue | Only when staff qualify it |
| "Service Request" form (existing customer) | Operations | **Never automatically.** These are service requests, not sales |
| Careers application | Not in the CRM (stays in Careers) | Never |
| Phone, email, referral or walk-in | Entered with **Leads → Add lead** | Only when staff qualify it |

A new **unassigned** lead notifies the people who work that area (sales or service). A lead that already has an owner notifies only that owner. New leads are marked **New**. Without *Assign leads*, use **Assign to me** to take an unassigned lead before working on it. Spam and test submissions are hidden from the default list
(use the Classification filter to see them).

## 3. The 13-step lifecycle (verified end to end in tests and in the browser)

1. **Inquiry received:** website form or **Add lead**.
2. **Review:** open the lead and read the customer requirements.
3. **Classify:** Valid lead, Spam or Test, plus priority (Low, Normal, High, Urgent).
4. **Assign:** choose an owner or press **Assign to me**. The owner is notified.
5. **Contact the customer:** set the status to **Contacted** and log a call or email under **Log an activity**.
6. **Schedule a follow-up:** "What needs to be done", the due date and time, and who it is for.
7. **Qualify:** press **Create opportunity**. The lead becomes **Qualified** and a deal is created with the estimated value and expected close date.
8. **Proposal Sent:** move the deal (detail page or board).
9. **Negotiation.**
10. **Close:**
    - **Closed Won** needs an owner and asks for confirmation;
    - **Closed Lost** needs a lost reason.
11. **Complete follow-ups:** complete them with an outcome note, or cancel them.
12. **Timeline:** shows every step (who, what, when).
13. **Report:** the Overview and Reports tabs update, and data can be exported to CSV.

A lead that will not go further is set to **Disqualified** (new business) or **Resolved** (service request).

## 4. Rules to know

- Once a lead has an opportunity, its stage is managed on the opportunity. The lead follows automatically.
- If someone else saved the same record first, you see "changed by someone else, reload". Nothing is overwritten.
- You cannot save a company, contact or property that already exists. The message links to the existing record.
- Estimated and won values are estimates, not collected revenue. The CRM has no invoices or accounting.
- Reminders arrive in **Notifications**:
  - a follow-up is due within 24 hours or is overdue;
  - a lead has been unassigned for 4 hours;
  - an email notification really failed (not "email not configured").

## 5. Exports

Reports → Export CSV covers leads, opportunities, contacts, companies, properties, follow-ups and the report summary.

- Each export is recorded in the audit log with who downloaded it.
- Cells that could run as spreadsheet formulas are neutralised.
- Exports contain customer personal data: store and share them carefully.
