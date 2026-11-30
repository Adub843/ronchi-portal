# Vendor alarm links and training layout: research notes

Researched 2026-11-29 from vendor sites only. "Verified" means the page was fetched and read on that date. "Not verified" means the fetch was blocked or the file could not be read; the reason is given in section 6.

Rockwell base for PDFs: `https://literature.rockwellautomation.com/idc/groups/literature/documents/` (shortened to `LIT/` in the tables).

## 1. Rockwell public sources

| Part family | What it covers | Publication | URL | Access |
|---|---|---|---|---|
| Kinetix 300 | Ch. 7 troubleshooting: display behaviour, error codes (p. 155), clearing faults (p. 158) | 2097-UM001F, Kinetix 300 EtherNet/IP Indexing Servo Drives User Manual | `LIT/um/2097-um001_-en-p.pdf` | Free, verified |
| Kinetix 5500 | User manual, plus a separate fault code spreadsheet | 2198-UM001; 2198-RD005 Kinetix 5500 Servo Drive Fault Codes Reference Data | `LIT/um/2198-um001_-en-p.pdf`, `LIT/rd/2198-rd005_-en-p.xlsx` | Free per Rockwell's index page; files not verified |
| Kinetix 5700 | User manual, plus a separate fault code spreadsheet | 2198-UM002; 2198-RD003 Kinetix 5700 Servo Drive Fault Codes Reference Data | `LIT/um/2198-um002_-en-p.pdf`, `LIT/rd/2198-rd003_-en-p.xlsx` | Free per index page; files not verified |
| Kinetix 6200/6500 | Ch. 8 troubleshooting: fault codes (p. 189), display messages, status indicators | 2094-UM002I | `LIT/um/2094-um002_-en-p.pdf` | Free, verified |
| PowerFlex 523/525 | Quick start points to a fault code list on its p. 30 and names 520-UM001 as the full manual | 520-QS001B Quick Start; 520-UM001 PowerFlex 520-Series User Manual | `LIT/qs/520-qs001_-en-e.pdf`, `LIT/um/520-um001_-en-e.pdf` | QS free, verified; UM not verified |
| PanelView Plus 7 | Ch. 8 troubleshooting (p. 191): status indicators, start-up, touch, display, Ethernet; system event log (p. 91) | 2711P-UM008K | `LIT/um/2711p-um008_-en-p.pdf` | Free, verified |
| PanelView Plus 6 and older | Ch. 9: start-up information and error messages (pp. 209-211) | 2711P-UM001K | `LIT/um/2711p-um001_-en-p.pdf` | Free, verified |
| FactoryTalk View ME | Set up alarms (p. 96); FactoryTalk Diagnostics and the [DIAGNOSTICS] display (pp. 129-141); runtime communication errors (p. 251) | VIEWME-UM004T (v16) | `LIT/um/viewme-um004_-en-e.pdf` | Free, verified |
| Logix controllers | How major, minor and I/O faults work. The code tables are not in the manual; they are in a spreadsheet | 1756-PM014P; 1756-RD001 Logix 5000 Controller and I/O Fault Codes | `LIT/pm/1756-pm014_-en-p.pdf`, `LIT/rd/1756-rd001_-en-p.xlsx` | PM free, verified; spreadsheet not verified |
| ControlLogix/GuardLogix 5580 | Fault messages on the controller display (online manual page) | 1756-UM543 | https://www.rockwellautomation.com/en-us/docs/technical/logix5000/_online/1756-um543/controllogix-5580-and-guardlogix-5580-controllers-/status-indicators/fault-messages.html | Free, verified |
| Guardmaster relays | Ch. 5 status indicators (p. 31); Ch. 11 troubleshooting by PWR/Fault indicator state (p. 49) | 440R-UM013I | `LIT/um/440r-um013_-en-p.pdf` | Free, verified |
| Stratix 5700 | Ch. 5 Troubleshoot the Switch (p. 333). Not a short document | 1783-UM007Q | `LIT/um/1783-um007_-en-p.pdf` | Free, verified |
| EtherNet/IP modules | Ch. 3 NET and LINK status indicators (p. 29); web diagnostics; PowerFlex adapters | ENET-AT003B, Troubleshoot EtherNet/IP Networks | `LIT/at/enet-at003_-en-p.pdf` | Free, verified |

Index pages that list these links, all verified:
[standalone drives](https://www.rockwellautomation.com/en-us/support/documentation/technical/motion-control/standalone-control-servo-drives.html),
[single-axis drives](https://www.rockwellautomation.com/en-us/support/documentation/technical/motion-control/single-axis-control-servo-drives.html),
[multi-axis drives](https://www.rockwellautomation.com/en-us/support/documentation/technical/motion-control/multi-axis-control-servo-drives.html),
[switches](https://www.rockwellautomation.com/en-us/support/documentation/technical/network-security-and-infrastructure/industrial-ethernet-switches.html).

Notes:

- Kinetix 300 is discontinued as of July 2024 per the standalone drives page above.
- Rockwell now publishes drive and controller fault codes as spreadsheets, not as manual chapters. Its online help says of the 1756-RD001 link: you "might be asked to log in" to a Rockwell web account, and "You do not need a support contract." Source: https://www.rockwellautomation.com/en-us/docs/studio-5000-logix-designer/37-00/contents-ditamap/instruction-set/input-output-instructions/major-fault-types-and-codes.html
- The `_-en-p` file name always serves the latest revision. 1756-PM014 was at revision P dated November 2026 when read, so page numbers move over time.

### Rockwell Knowledgebase

- Address: https://support.rockwellautomation.com/ (linked as "Knowledgebase" from Rockwell's PowerFlex 525 page: https://www.rockwellautomation.com/en-us/products/hardware/allen-bradley/drives-and-motors/low-voltage-ac-drives/compact-drives/25b-powerflex-525.html). Older Rockwell guides give `rockwellautomation.custhelp.com` (GMSC-UM001D: `LIT/um/gmsc-um001_-en-p.pdf`).
- Rockwell identifies articles by "Answer ID" numbers (same guide).
- A TechConnect authorization number added to the account "gives access to all platform content" in Rockwell's own how-to, which implies some articles are contract-only: https://www.rockwellautomation.com/en-au/support/knowledgebase/my-techconnect/techconnect-support-how-to
- Not publicly linkable: I found no Rockwell document that publishes a search-URL pattern, and the support site refuses automated fetches, so no query link could be tested. Which individual articles are open, sign-in only or TechConnect only cannot be told from outside. Do not generate search links from fault codes.

## 2. Bosch Rexroth public sources

| Part family | What it covers | Document | URL | Access |
|---|---|---|---|---|
| ctrlX DRIVE | One topic per diagnostic code (F2026, F2028, F8027, F8060, E2061 seen in search results) | Product Information Portal topics | `https://docs.automation.boschrexroth.com/doc/<id>/<slug>/<version>/en/`, e.g. https://docs.automation.boschrexroth.com/doc/1100035385/f8027-sto-while-drive-enabled/1-01/en/?inTopicJump=F8027 | Opens without sign-in, but body is script-rendered; content not verified |
| ctrlX DRIVE | Error classes by number range (F2 non-fatal, F4 master communication, F6 emergency stop, F8 fatal, F3/F7/F83 safety) | "Error classes and error responses" | https://docs.automation.boschrexroth.com/pdf/document/ID1765331_383210830?filename=Error+classes+and+error+responses&lang=eng | Free, verified |
| ctrlX DRIVE | Diagnostic LED colours and flash patterns | "Diagnostic LED" | https://docs.automation.boschrexroth.com/pdf/document/ID1765258_525636408?filename=Diagnostic+LED&lang=eng | Free, verified |
| ctrlX DRIVE | Full code reference | "ctrlX DRIVE / eLION Diagnostic Messages of Runtime A*S-V-06RS Reference Book" (title from search listing) | Portal PDF export, document ID1987539_417119968 | Not verified |
| IndraDrive, IndraDrive Cs (MPx firmware) | F-, E-, C- code reference | Not identified on a Rexroth page | Search by document number at https://www.boschrexroth.com/en/us/download-center/ | Download page verified; document not found |
| IndraMotion MLC | Controller diagnostics | Not identified on a Rexroth page | Same download page | Not found |

- The US download page searches by product group, keyword or document number and showed no sign-in requirement. Source: https://www.boschrexroth.com/en/us/download-center/
- The "Media Directory" is linked from https://www.boschrexroth.com/en/us/products/product-groups/electric-drives-and-controls/topics/documentation-and-resources/ but refuses automated fetches.
- Rexroth PDFs are served at `https://www.boschrexroth.com/media/<uuid>`. Four such links returned data I could not read, so their titles are unconfirmed. Whether a UUID survives a new edition is unknown.

## 3. Deep-linking by fault code

| Family | What we can link | Suggested link text |
|---|---|---|
| Kinetix 300, 6500 | Whole PDF. `#page=N` is a browser PDF feature, not a vendor anchor, and N changes with revisions. Store the chapter name and page as text instead | "Rockwell manual 2097-UM001, chapter 7, Error Codes" |
| Kinetix 5500, 5700; Logix controllers | Spreadsheet download only. No per-code link | "Rockwell fault code list 2198-RD005 (spreadsheet; may ask for a free sign-in)" |
| PowerFlex 525 | Whole PDF | "Rockwell PowerFlex 520-Series manual 520-UM001, Troubleshooting" |
| PanelView / FactoryTalk View ME | Whole PDF | "Rockwell 2711P-UM008, chapter 8" or "VIEWME-UM004, FactoryTalk Diagnostics" |
| Logix online manuals | Per-topic HTML page, such as the 1756-UM543 page above | "Rockwell: controller fault messages" |
| Guardmaster, Stratix, EtherNet/IP | Whole PDF | Publication number plus chapter |
| Rockwell Knowledgebase | Home page only; give the reader the search words | "Search the Rockwell Knowledgebase for: PowerFlex 525 F004" |
| ctrlX DRIVE | Per-code topic page exists; the `latest` form looks the most durable but is untested | "Bosch Rexroth: F8027 STO while drive enabled" |
| IndraDrive / MLC | Download page plus document number, once known | "Bosch Rexroth downloads: search R911..." |

Store links in a table keyed by vendor, family and code so they can be corrected without editing articles.

## 4. Copyright and terms

- Rockwell, Terms and Conditions of Access: the user may not, without prior written permission, "perform 'deep links'" relative to any other website; the same page bars copying or republishing site material and using Rockwell trademarks as a link. https://www.rockwellautomation.com/en-us/company/about-us/legal-notices/terms-and-conditions-of-access.html
- Bosch Rexroth, Legal Notice: "complete or partial reproduction, distribution, transfer, modification or other use" for public or commercial purposes needs prior consent. It has no clause about linking. https://www.boschrexroth.com/en/us/legal-notice/

Recommendation: write causes and remedies in our own words from our machine experience; cite the vendor publication number and chapter; link out. Do not copy vendor tables, re-host PDFs or spreadsheets, or use vendor logos. Because Rockwell's terms name deep links, either ask Rockwell for written permission to link straight to PDFs, or link to the four index pages in section 1 and name the publication. This is a reading of the terms, not legal advice.

## 5. Training platform layout to model

**TalentLMS.** Courses are made of units; learning paths bundle up to 40 courses in optional sections, taken in order or freely, with completion by all, a percentage or named courses, and a certificate on completion. Groups hand a set of courses to everyone in them. Branches are separate sub-portals with their own URL, branding, administrators, users and catalog, and are described as suited to separate customer audiences. Group reports show member progress.
Sources: https://help.talentlms.com/hc/en-us/articles/9651522351260-What-is-the-difference-between-groups-and-branches-in-TalentLMS , https://help.talentlms.com/hc/en-us/articles/21712800370204-How-to-create-and-manage-Learning-Paths-in-TalentLMS

**SafetyCulture Training** (help pages now branded "Mitti by SafetyCulture"). Courses contain lessons of type Standard, Discussion, Assignment, Practical or Meeting. Lessons can require a minimum score and lock after completion; courses can issue a certificate. Courses are assigned directly to users, groups, sites or everyone, or by rules on user fields, and are marked optional, mandatory with a due date, or recurring.
Sources: https://help.mitti.com/003474 , https://help.mitti.com/003472

**Dozuki.** Courses are built from an approved work instruction, then a knowledge check that must be passed, then observed practice verified by a trainer. Assignment follows job role. A skills matrix shows qualified, in progress, not started or due soon. A revised procedure re-enrols workers.
Source: https://www.dozuki.com/solutions/need/training/

**Poka.** Micro-lessons at the workstation; the skills matrix updates when a lesson is completed and endorsed. One-point lessons are short, visual, cover one narrow task, explain what, how and why, open from a QR code, and show managers who has read them.
Sources: https://www.poka.io/en/resource/product-demo/learning-and-development-demo/ , https://www.poka.io/en/blog/the-power-of-digital-single-point-lessons-in-manufacturing/

### Recommended structure for our portal

Object model:

- **Course**: audience (operator or maintenance), machine models or serial ranges it applies to, version.
- **Module**: an ordered section of a course, such as start-up, changeover, cleaning, alarms.
- **Lesson**: one of how-to, one-point lesson, alarm lesson or reference link. A lesson points at a knowledge base article so the text lives in one place. Leave a video field empty for later.
- **Check**: a short quiz per module with a pass mark.
- **Sign-off**: a named trainer or supervisor confirms observed practice on the machine, with date and serial number.
- **Entitlement**: customer to course, set by our admin, optionally limited to that customer's serial numbers.
- **Enrolment and record**: learner, lesson progress, check score, sign-off, certificate, and the course version completed.

Learner screens: my courses with progress; course outline; lesson view with a "mark as read" step; quiz; certificate; alarm lookup by code or serial number that links to the matching lesson.

Customer supervisor screens: add operators, assign entitled courses, record sign-offs, team matrix of people against courses.

Our admin screens: course builder from knowledge base articles; customer entitlement picker; publish and version control with a "retrain on change" flag; completion report per customer; vendor link table from section 3.

## 6. Open questions and things not verified

- Rockwell PDFs 2198-UM001, 2198-UM002 and 520-UM001 failed to fetch. The first two addresses come from Rockwell's index pages. The 520-UM001 address follows the naming pattern of 520-QS001 and is a guess.
- Spreadsheets 2198-RD005, 2198-RD003 and 1756-RD001 returned data but could not be read. Whether they ask for a sign-in was not seen.
- Rockwell Knowledgebase pages refused automated fetches. No article URL, search URL or access level was confirmed.
- Bosch Rexroth: no official IndraDrive, IndraDrive Cs or IndraMotion MLC diagnostics document was confirmed. Leads from memory, not from a source: IndraDrive troubleshooting guide R911297319 (older MPx firmware) and diagnostic messages reference R911326738 (MPx-16 to MPx-21). Confirm both on the download page. A Rexroth community post says the IndraWorks Ds online help holds the full code list; that is a forum post, not a vendor statement.
- Product Information Portal topic pages and two of its PDF exports did not return readable content. Link stability over firmware versions is untested.
- Which drive and firmware the cam capper uses decides which Rexroth reference applies. Check the nameplate and the manual.
- Rockwell's deep-link clause needs a decision from the owner or a lawyer.
- GuardLogix safety-specific fault codes were not looked up separately; they are expected in 1756-RD001.
- Poka's page does not say who endorses a skill. Docebo and Tulip were not reviewed.
