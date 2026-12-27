import type {
  Activity,
  Baseline,
  BaselineActivitySnapshot,
  DelayEvent,
  Dependency,
  ExchangeRate,
  Project,
  Resource,
  ResourceAssignment,
  WBSNode,
  WorkCalendar,
} from '@/types/domain';
import type { ActivityCodeType, ActivityCodeValue } from '@/types/codes';
import type { ActivityStep } from '@/types/steps';
import type { ProjectBundle } from '@/types/io';
import { computeSchedule } from '@/engine/cpm';

export const SEED_PROJECT_ID = 'proj-commercial-tower';
const CAL_MENA_ID = 'cal-mena-5day';
const CAL_SITE_6DAY_ID = 'cal-site-6day';
const BL_ORIGINAL_ID = 'bl-original-001';

/**
 * Builds the realistic "Commercial Building Construction" sample project.
 * Contains 7 WBS phases, 34 activities & milestones, all 4 dependency types (FS/SS/FF/SF)
 * with positive lags & negative leads, MENA Fri-Sat calendar + holidays,
 * multi-currency resources (Labor, Equipment, Material, Fixed Cost), and initial actuals.
 *
 * Note: Baseline activity snapshots are finalized by CPM in Phase 2 (and populated cleanly here).
 */
export function buildSeedProjectBundle(): ProjectBundle {
  const now = '2026-04-15T08:00:00.000Z';

  const calendars: WorkCalendar[] = [
    {
      id: CAL_MENA_ID,
      projectId: SEED_PROJECT_ID,
      name: 'MENA Standard (Sun–Thu, 8h)',
      nameAr: 'التقويم القياسي للشرق الأوسط (الأحد–الخميس، 8 ساعات)',
      // Sun=0, Mon=1, Tue=2, Wed=3, Thu=4 working; Fri=5, Sat=6 off
      workingDays: [true, true, true, true, true, false, false],
      hoursPerDay: 8,
      holidays: [
        { date: '2026-01-07', name: 'Coptic Christmas', nameAr: 'عيد الميلاد المجيد' },
        { date: '2026-01-25', name: 'National Holiday', nameAr: 'عطلة وطنية' },
        { date: '2026-03-20', name: 'Eid al-Fitr (Day 1)', nameAr: 'عيد الفطر المبارك - يوم 1' },
        { date: '2026-03-21', name: 'Eid al-Fitr (Day 2)', nameAr: 'عيد الفطر المبارك - يوم 2' },
        { date: '2026-03-22', name: 'Eid al-Fitr (Day 3)', nameAr: 'عيد الفطر المبارك - يوم 3' },
        { date: '2026-05-01', name: 'Labor Day', nameAr: 'عيد العمال' },
        { date: '2026-05-27', name: 'Eid al-Adha (Day 1)', nameAr: 'عيد الأضحى المبارك - يوم 1' },
        { date: '2026-05-28', name: 'Eid al-Adha (Day 2)', nameAr: 'عيد الأضحى المبارك - يوم 2' },
        { date: '2026-07-23', name: 'Revolution Day', nameAr: 'عيد الثورة' },
      ],
      isDefault: true,
    },
    {
      id: CAL_SITE_6DAY_ID,
      projectId: SEED_PROJECT_ID,
      name: 'Site Concrete Crew (Sat–Thu, 8h)',
      nameAr: 'تقويم طاقم الموقع (السبت–الخميس، 8 ساعات)',
      // Only Friday off
      workingDays: [true, true, true, true, true, false, true],
      hoursPerDay: 8,
      holidays: [
        { date: '2026-03-20', name: 'Eid al-Fitr (Day 1)', nameAr: 'عيد الفطر المبارك - يوم 1' },
        { date: '2026-05-27', name: 'Eid al-Adha (Day 1)', nameAr: 'عيد الأضحى المبارك - يوم 1' },
      ],
      isDefault: false,
    },
  ];

  const exchangeRates: ExchangeRate[] = [
    { id: 'fx-usd', projectId: SEED_PROJECT_ID, currencyCode: 'USD', rateToBase: 1.0, updatedAt: now },
    { id: 'fx-egp', projectId: SEED_PROJECT_ID, currencyCode: 'EGP', rateToBase: 0.0205, updatedAt: now },
    { id: 'fx-sar', projectId: SEED_PROJECT_ID, currencyCode: 'SAR', rateToBase: 0.2667, updatedAt: now },
    { id: 'fx-aed', projectId: SEED_PROJECT_ID, currencyCode: 'AED', rateToBase: 0.2723, updatedAt: now },
    { id: 'fx-eur', projectId: SEED_PROJECT_ID, currencyCode: 'EUR', rateToBase: 1.085, updatedAt: now },
  ];

  const project: Project = {
    id: SEED_PROJECT_ID,
    code: 'COM-HQ-2026',
    name: 'Commercial Building Construction',
    nameAr: 'مشروع إنشاء مبنى تجاري إداري',
    description: '5-floor Grade-A commercial office building with underground parking, curtain wall facade, and full MEP fit-out.',
    descriptionAr: 'مبنى تجاري إداري من 5 طوابق مع جراج تحت الأرض وواجهة زجاجية (Curtain Wall) وأعمال كهروميكانيكية متكاملة.',
    startDate: '2026-01-04',
    dataDate: '2026-04-15',
    defaultCalendarId: CAL_MENA_ID,
    baseCurrency: 'USD',
    activeBaselineId: BL_ORIGINAL_ID,
    eacFormula: 'cpi',
    evBasis: 'physical',
    lagCalendarMode: 'predecessor',
    createdAt: now,
    updatedAt: now,
  };

  const wbsNodes: WBSNode[] = [
    { id: 'wbs-1', projectId: SEED_PROJECT_ID, parentId: null, code: '1', name: 'Pre-Construction & Mobilization', nameAr: 'الأعمال التمهيدية وتجهيز الموقع', sortOrder: 10, isCollapsed: false },
    { id: 'wbs-2', projectId: SEED_PROJECT_ID, parentId: null, code: '2', name: 'Earthwork & Foundations', nameAr: 'أعمال الحفر والأساسات', sortOrder: 20, isCollapsed: false },
    { id: 'wbs-3', projectId: SEED_PROJECT_ID, parentId: null, code: '3', name: 'Concrete Superstructure', nameAr: 'الهيكل الخرساني العلوي', sortOrder: 30, isCollapsed: false },
    { id: 'wbs-4', projectId: SEED_PROJECT_ID, parentId: null, code: '4', name: 'Masonry & Facade Envelope', nameAr: 'المباني والواجهات الخارجية', sortOrder: 40, isCollapsed: false },
    { id: 'wbs-5', projectId: SEED_PROJECT_ID, parentId: null, code: '5', name: 'MEP Rough-In & Equipment', nameAr: 'الأعمال الكهروميكانيكية (تأسيس ومعدات)', sortOrder: 50, isCollapsed: false },
    { id: 'wbs-6', projectId: SEED_PROJECT_ID, parentId: null, code: '6', name: 'Interior Finishing & Fit-Out', nameAr: 'التشطيبات الداخلية', sortOrder: 60, isCollapsed: false },
    { id: 'wbs-7', projectId: SEED_PROJECT_ID, parentId: null, code: '7', name: 'Testing, Commissioning & Handover', nameAr: 'الاختبارات والتشغيل والتسليم الابتدائي', sortOrder: 70, isCollapsed: false },
  ];

  const activities: Activity[] = [
    // Phase 1: Pre-Construction
    { id: 'act-1000', projectId: SEED_PROJECT_ID, wbsId: 'wbs-1', activityCode: 'A1000', name: 'Notice to Proceed (NTP)', nameAr: 'أمر الإسناد وبدء المشروع', nodeType: 'milestone', milestoneType: 'start', durationDays: 0, calendarId: null, durationPercentComplete: 100, physicalPercentComplete: 100, actualStart: '2026-01-04', actualFinish: '2026-01-04', fixedCost: 0, fixedCostCurrency: 'USD', actualFixedCost: 0, constraintType: 'ASAP', sortOrder: 101 },
    { id: 'act-1010', projectId: SEED_PROJECT_ID, wbsId: 'wbs-1', activityCode: 'A1010', name: 'Building Permits & Approvals', nameAr: 'التراخيص والموافقات الهندسية', nodeType: 'task', durationDays: 10, calendarId: null, durationPercentComplete: 100, physicalPercentComplete: 100, actualStart: '2026-01-04', actualFinish: '2026-01-18', fixedCost: 18000, fixedCostCurrency: 'USD', actualFixedCost: 18000, constraintType: 'ASAP', sortOrder: 102 },
    { id: 'act-1020', projectId: SEED_PROJECT_ID, wbsId: 'wbs-1', activityCode: 'A1020', name: 'Site Mobilization & Hoarding', nameAr: 'تجهيز الموقع والسور المؤقت', nodeType: 'task', durationDays: 8, calendarId: null, durationPercentComplete: 100, physicalPercentComplete: 100, actualStart: '2026-01-08', actualFinish: '2026-01-20', fixedCost: 12000, fixedCostCurrency: 'USD', actualFixedCost: 12500, constraintType: 'ASAP', sortOrder: 103 },
    { id: 'act-1030', projectId: SEED_PROJECT_ID, wbsId: 'wbs-1', activityCode: 'A1030', name: 'Shop Drawings (Structural)', nameAr: 'اللوحات التنفيذية الإنشائية', nodeType: 'task', durationDays: 12, calendarId: null, durationPercentComplete: 100, physicalPercentComplete: 100, actualStart: '2026-01-04', actualFinish: '2026-01-21', fixedCost: 15000, fixedCostCurrency: 'USD', actualFixedCost: 15000, constraintType: 'ASAP', sortOrder: 104 },
    { id: 'act-1040', projectId: SEED_PROJECT_ID, wbsId: 'wbs-1', activityCode: 'A1040', name: 'Site Supervision & Preliminaries', nameAr: 'الإشراف والمصاريف غير المباشرة', nodeType: 'loe', durationDays: 1, calendarId: null, durationPercentComplete: 40, physicalPercentComplete: 40, fixedCost: 0, fixedCostCurrency: 'USD', actualFixedCost: 0, constraintType: 'ASAP', sortOrder: 105 },

    // Phase 2: Earthwork & Foundations
    { id: 'act-2010', projectId: SEED_PROJECT_ID, wbsId: 'wbs-2', activityCode: 'A2010', name: 'Excavation & Shoring Works', nameAr: 'أعمال الحفر وسند الجوانب', nodeType: 'task', durationDays: 15, calendarId: CAL_SITE_6DAY_ID, durationPercentComplete: 100, physicalPercentComplete: 100, actualStart: '2026-01-21', actualFinish: '2026-02-08', fixedCost: 0, fixedCostCurrency: 'USD', actualFixedCost: 0, constraintType: 'ASAP', sortOrder: 201 },
    { id: 'act-2020', projectId: SEED_PROJECT_ID, wbsId: 'wbs-2', activityCode: 'A2020', name: 'Dewatering & Soil Compaction', nameAr: 'سحب المياه الجوفية ودك التربة', nodeType: 'task', durationDays: 8, calendarId: CAL_SITE_6DAY_ID, durationPercentComplete: 100, physicalPercentComplete: 100, actualStart: '2026-01-26', actualFinish: '2026-02-05', fixedCost: 9000, fixedCostCurrency: 'USD', actualFixedCost: 9800, constraintType: 'ASAP', sortOrder: 202 },
    { id: 'act-2030', projectId: SEED_PROJECT_ID, wbsId: 'wbs-2', activityCode: 'A2030', name: 'Plain Concrete Blinding', nameAr: 'الخرسانة العادية للأساسات', nodeType: 'task', durationDays: 4, calendarId: null, durationPercentComplete: 100, physicalPercentComplete: 100, actualStart: '2026-02-09', actualFinish: '2026-02-12', fixedCost: 0, fixedCostCurrency: 'USD', actualFixedCost: 0, constraintType: 'ASAP', sortOrder: 203 },
    { id: 'act-2040', projectId: SEED_PROJECT_ID, wbsId: 'wbs-2', activityCode: 'A2040', name: 'Waterproofing Membrane', nameAr: 'أعمال العزل المائي للأساسات', nodeType: 'task', durationDays: 5, calendarId: null, durationPercentComplete: 100, physicalPercentComplete: 100, actualStart: '2026-02-15', actualFinish: '2026-02-19', fixedCost: 14000, fixedCostCurrency: 'USD', actualFixedCost: 13800, constraintType: 'ASAP', sortOrder: 204 },
    { id: 'act-2050', projectId: SEED_PROJECT_ID, wbsId: 'wbs-2', activityCode: 'A2050', name: 'Raft Foundation Rebar & Formwork', nameAr: 'حدادة ونجارة اللبشة المسلحة', nodeType: 'task', durationDays: 12, calendarId: null, durationPercentComplete: 100, physicalPercentComplete: 100, actualStart: '2026-02-22', actualFinish: '2026-03-09', fixedCost: 0, fixedCostCurrency: 'USD', actualFixedCost: 0, constraintType: 'ASAP', sortOrder: 205 },
    { id: 'act-2060', projectId: SEED_PROJECT_ID, wbsId: 'wbs-2', activityCode: 'A2060', name: 'Raft Foundation Concrete Pour', nameAr: 'صب خرسانة اللبشة المسلحة', nodeType: 'task', durationDays: 3, calendarId: null, durationPercentComplete: 100, physicalPercentComplete: 100, actualStart: '2026-03-10', actualFinish: '2026-03-12', fixedCost: 0, fixedCostCurrency: 'USD', actualFixedCost: 0, constraintType: 'ASAP', sortOrder: 206 },
    { id: 'act-2070', projectId: SEED_PROJECT_ID, wbsId: 'wbs-2', activityCode: 'A2070', name: 'Substructure Complete', nameAr: 'اكتمال أعمال الأساسات', nodeType: 'milestone', milestoneType: 'finish', durationDays: 0, calendarId: null, durationPercentComplete: 100, physicalPercentComplete: 100, actualStart: '2026-03-12', actualFinish: '2026-03-12', fixedCost: 0, fixedCostCurrency: 'USD', actualFixedCost: 0, constraintType: 'ASAP', sortOrder: 207 },

    // Phase 3: Concrete Superstructure
    { id: 'act-3010', projectId: SEED_PROJECT_ID, wbsId: 'wbs-3', activityCode: 'A3010', name: 'Basement Columns & Retaining Walls', nameAr: 'أعمدة وحوائط البدروم الخرسانية', nodeType: 'task', durationDays: 12, calendarId: null, durationPercentComplete: 100, physicalPercentComplete: 100, actualStart: '2026-03-18', actualFinish: '2026-04-06', fixedCost: 0, fixedCostCurrency: 'USD', actualFixedCost: 0, constraintType: 'ASAP', sortOrder: 301 },
    { id: 'act-3020', projectId: SEED_PROJECT_ID, wbsId: 'wbs-3', activityCode: 'A3020', name: 'Ground Floor Slab', nameAr: 'سقف الدور الأرضي', nodeType: 'task', durationDays: 10, calendarId: null, durationPercentComplete: 75, physicalPercentComplete: 68, actualStart: '2026-04-07', fixedCost: 0, fixedCostCurrency: 'USD', actualFixedCost: 0, constraintType: 'ASAP', sortOrder: 302 },
    { id: 'act-3030', projectId: SEED_PROJECT_ID, wbsId: 'wbs-3', activityCode: 'A3030', name: '1st Floor Columns & Slab', nameAr: 'أعمدة وسقف الدور الأول', nodeType: 'task', durationDays: 12, calendarId: null, durationPercentComplete: 0, physicalPercentComplete: 0, fixedCost: 0, fixedCostCurrency: 'USD', actualFixedCost: 0, constraintType: 'ASAP', sortOrder: 303 },
    { id: 'act-3040', projectId: SEED_PROJECT_ID, wbsId: 'wbs-3', activityCode: 'A3040', name: '2nd Floor Columns & Slab', nameAr: 'أعمدة وسقف الدور الثاني', nodeType: 'task', durationDays: 12, calendarId: null, durationPercentComplete: 0, physicalPercentComplete: 0, fixedCost: 0, fixedCostCurrency: 'USD', actualFixedCost: 0, constraintType: 'ASAP', sortOrder: 304 },
    { id: 'act-3050', projectId: SEED_PROJECT_ID, wbsId: 'wbs-3', activityCode: 'A3050', name: '3rd & 4th Floors Superstructure', nameAr: 'أعمدة وأسقف الدورين الثالث والرابع', nodeType: 'task', durationDays: 20, calendarId: null, durationPercentComplete: 0, physicalPercentComplete: 0, fixedCost: 0, fixedCostCurrency: 'USD', actualFixedCost: 0, constraintType: 'ASAP', sortOrder: 305 },
    { id: 'act-3060', projectId: SEED_PROJECT_ID, wbsId: 'wbs-3', activityCode: 'A3060', name: 'Roof Slab & Parapet Walls', nameAr: 'سقف السطح ودروة المبنى', nodeType: 'task', durationDays: 10, calendarId: null, durationPercentComplete: 0, physicalPercentComplete: 0, fixedCost: 0, fixedCostCurrency: 'USD', actualFixedCost: 0, constraintType: 'ASAP', sortOrder: 306 },
    { id: 'act-3070', projectId: SEED_PROJECT_ID, wbsId: 'wbs-3', activityCode: 'A3070', name: 'Topping Out Milestone', nameAr: 'اكتمال الهيكل الخرساني', nodeType: 'milestone', milestoneType: 'finish', durationDays: 0, calendarId: null, durationPercentComplete: 0, physicalPercentComplete: 0, fixedCost: 0, fixedCostCurrency: 'USD', actualFixedCost: 0, constraintType: 'ASAP', sortOrder: 307 },

    // Phase 4: Masonry & Facade
    { id: 'act-4010', projectId: SEED_PROJECT_ID, wbsId: 'wbs-4', activityCode: 'A4010', name: 'Blockwork & Internal Partitions (G–2F)', nameAr: 'أعمال المباني والقواطيع (الأرضي - الثاني)', nodeType: 'task', durationDays: 18, calendarId: null, durationPercentComplete: 0, physicalPercentComplete: 0, fixedCost: 0, fixedCostCurrency: 'USD', actualFixedCost: 0, constraintType: 'ASAP', sortOrder: 401 },
    { id: 'act-4020', projectId: SEED_PROJECT_ID, wbsId: 'wbs-4', activityCode: 'A4020', name: 'Blockwork & Internal Partitions (3F–Roof)', nameAr: 'أعمال المباني والقواطيع (الثالث - السطح)', nodeType: 'task', durationDays: 15, calendarId: null, durationPercentComplete: 0, physicalPercentComplete: 0, fixedCost: 0, fixedCostCurrency: 'USD', actualFixedCost: 0, constraintType: 'ASAP', sortOrder: 402 },
    { id: 'act-4030', projectId: SEED_PROJECT_ID, wbsId: 'wbs-4', activityCode: 'A4030', name: 'Curtain Wall Facade (Subcontract)', nameAr: 'توريد وتركيب الواجهة الزجاجية (مقاول باطن)', nodeType: 'task', durationDays: 25, calendarId: null, durationPercentComplete: 0, physicalPercentComplete: 0, fixedCost: 145000, fixedCostCurrency: 'EUR', actualFixedCost: 0, constraintType: 'ASAP', sortOrder: 403 },
    { id: 'act-4040', projectId: SEED_PROJECT_ID, wbsId: 'wbs-4', activityCode: 'A4040', name: 'Roof Thermal & Waterproof Insulation', nameAr: 'عزل حراري ومائي للسطح', nodeType: 'task', durationDays: 8, calendarId: null, durationPercentComplete: 0, physicalPercentComplete: 0, fixedCost: 22000, fixedCostCurrency: 'USD', actualFixedCost: 0, constraintType: 'ASAP', sortOrder: 404 },

    // Phase 5: MEP Rough-In
    { id: 'act-5010', projectId: SEED_PROJECT_ID, wbsId: 'wbs-5', activityCode: 'A5010', name: 'Electrical Conduits & Risers', nameAr: 'تمديدات الكهرباء والصواعد الرئيسية', nodeType: 'task', durationDays: 20, calendarId: null, durationPercentComplete: 0, physicalPercentComplete: 0, fixedCost: 0, fixedCostCurrency: 'USD', actualFixedCost: 0, constraintType: 'ASAP', sortOrder: 501 },
    { id: 'act-5020', projectId: SEED_PROJECT_ID, wbsId: 'wbs-5', activityCode: 'A5020', name: 'HVAC Ductwork & Chilled Water Piping', nameAr: 'مجاري هواء التكييف ومواسير المياه المبردة', nodeType: 'task', durationDays: 22, calendarId: null, durationPercentComplete: 0, physicalPercentComplete: 0, fixedCost: 0, fixedCostCurrency: 'USD', actualFixedCost: 0, constraintType: 'ASAP', sortOrder: 502 },
    { id: 'act-5030', projectId: SEED_PROJECT_ID, wbsId: 'wbs-5', activityCode: 'A5030', name: 'Plumbing & Firefighting Networks', nameAr: 'شبكات السباكة ومكافحة الحريق', nodeType: 'task', durationDays: 18, calendarId: null, durationPercentComplete: 0, physicalPercentComplete: 0, fixedCost: 0, fixedCostCurrency: 'USD', actualFixedCost: 0, constraintType: 'ASAP', sortOrder: 503 },
    { id: 'act-5040', projectId: SEED_PROJECT_ID, wbsId: 'wbs-5', activityCode: 'A5040', name: 'Elevators Supply & Installation', nameAr: 'توريد وتركيب المصاعد', nodeType: 'task', durationDays: 24, calendarId: null, durationPercentComplete: 0, physicalPercentComplete: 0, fixedCost: 92000, fixedCostCurrency: 'SAR', actualFixedCost: 0, constraintType: 'ASAP', sortOrder: 504 },

    // Phase 6: Interior Finishing
    { id: 'act-6010', projectId: SEED_PROJECT_ID, wbsId: 'wbs-6', activityCode: 'A6010', name: 'Internal Plastering & Screed', nameAr: 'أعمال المحارة الداخلية ولياسة الأرضيات', nodeType: 'task', durationDays: 18, calendarId: null, durationPercentComplete: 0, physicalPercentComplete: 0, fixedCost: 0, fixedCostCurrency: 'USD', actualFixedCost: 0, constraintType: 'ASAP', sortOrder: 601 },
    { id: 'act-6020', projectId: SEED_PROJECT_ID, wbsId: 'wbs-6', activityCode: 'A6020', name: 'Flooring (Porcelain & Marble)', nameAr: 'أعمال الأرضيات (بورسلين ورخام)', nodeType: 'task', durationDays: 16, calendarId: null, durationPercentComplete: 0, physicalPercentComplete: 0, fixedCost: 0, fixedCostCurrency: 'USD', actualFixedCost: 0, constraintType: 'ASAP', sortOrder: 602 },
    { id: 'act-6030', projectId: SEED_PROJECT_ID, wbsId: 'wbs-6', activityCode: 'A6030', name: 'Suspended Ceilings & Gypsum Works', nameAr: 'الأسقف المعلقة وأعمال الجبس بورد', nodeType: 'task', durationDays: 14, calendarId: null, durationPercentComplete: 0, physicalPercentComplete: 0, fixedCost: 0, fixedCostCurrency: 'USD', actualFixedCost: 0, constraintType: 'ASAP', sortOrder: 603 },
    { id: 'act-6040', projectId: SEED_PROJECT_ID, wbsId: 'wbs-6', activityCode: 'A6040', name: 'Painting & Wall Coatings', nameAr: 'أعمال الدهانات والتشطيبات النهائية', nodeType: 'task', durationDays: 15, calendarId: null, durationPercentComplete: 0, physicalPercentComplete: 0, fixedCost: 0, fixedCostCurrency: 'USD', actualFixedCost: 0, constraintType: 'ASAP', sortOrder: 604 },
    { id: 'act-6050', projectId: SEED_PROJECT_ID, wbsId: 'wbs-6', activityCode: 'A6050', name: 'MEP Final Fix & Lighting', nameAr: 'التركيبات النهائية للكهرباء والإنارة', nodeType: 'task', durationDays: 10, calendarId: null, durationPercentComplete: 0, physicalPercentComplete: 0, fixedCost: 0, fixedCostCurrency: 'USD', actualFixedCost: 0, constraintType: 'ASAP', sortOrder: 605 },

    // Phase 7: Handover
    { id: 'act-7010', projectId: SEED_PROJECT_ID, wbsId: 'wbs-7', activityCode: 'A7010', name: 'Testing & Commissioning (T&C)', nameAr: 'الاختبارات والتشغيل التجريبي للأنظمة', nodeType: 'task', durationDays: 10, calendarId: null, durationPercentComplete: 0, physicalPercentComplete: 0, fixedCost: 16000, fixedCostCurrency: 'USD', actualFixedCost: 0, constraintType: 'ASAP', sortOrder: 701 },
    { id: 'act-7020', projectId: SEED_PROJECT_ID, wbsId: 'wbs-7', activityCode: 'A7020', name: 'Snagging & Authority Inspections', nameAr: 'إنهاء الملاحظات واستلام الدفاع المدني', nodeType: 'task', durationDays: 6, calendarId: null, durationPercentComplete: 0, physicalPercentComplete: 0, fixedCost: 5000, fixedCostCurrency: 'USD', actualFixedCost: 0, constraintType: 'ASAP', sortOrder: 702 },
    { id: 'act-7030', projectId: SEED_PROJECT_ID, wbsId: 'wbs-7', activityCode: 'A7030', name: 'Project Handover', nameAr: 'التسليم الابتدائي للمشروع', nodeType: 'milestone', milestoneType: 'finish', durationDays: 0, calendarId: null, durationPercentComplete: 0, physicalPercentComplete: 0, fixedCost: 0, fixedCostCurrency: 'USD', actualFixedCost: 0, constraintType: 'ASAP', sortOrder: 703 },
  ];

  // Dependencies showcase all 4 link types (FS, SS, FF, SF) + positive lag + negative lead
  const dependencies: Dependency[] = [
    { id: 'dep-01', projectId: SEED_PROJECT_ID, predecessorId: 'act-1000', successorId: 'act-1010', type: 'FS', lagDays: 0 },
    { id: 'dep-02', projectId: SEED_PROJECT_ID, predecessorId: 'act-1000', successorId: 'act-1030', type: 'FS', lagDays: 0 },
    { id: 'dep-03', projectId: SEED_PROJECT_ID, predecessorId: 'act-1010', successorId: 'act-1020', type: 'SS', lagDays: 3 },
    { id: 'dep-04', projectId: SEED_PROJECT_ID, predecessorId: 'act-1010', successorId: 'act-2010', type: 'FS', lagDays: 0 },
    { id: 'dep-05', projectId: SEED_PROJECT_ID, predecessorId: 'act-1020', successorId: 'act-2010', type: 'FS', lagDays: 0 },
    { id: 'dep-06', projectId: SEED_PROJECT_ID, predecessorId: 'act-1030', successorId: 'act-2050', type: 'FS', lagDays: 0 },
    { id: 'dep-07', projectId: SEED_PROJECT_ID, predecessorId: 'act-2010', successorId: 'act-2020', type: 'SS', lagDays: 4 },
    { id: 'dep-08', projectId: SEED_PROJECT_ID, predecessorId: 'act-2010', successorId: 'act-2030', type: 'FS', lagDays: 0 },
    { id: 'dep-09', projectId: SEED_PROJECT_ID, predecessorId: 'act-2020', successorId: 'act-2030', type: 'FF', lagDays: 2 },
    { id: 'dep-10', projectId: SEED_PROJECT_ID, predecessorId: 'act-2030', successorId: 'act-2040', type: 'FS', lagDays: 1 },
    { id: 'dep-11', projectId: SEED_PROJECT_ID, predecessorId: 'act-2040', successorId: 'act-2050', type: 'FS', lagDays: 0 },
    { id: 'dep-12', projectId: SEED_PROJECT_ID, predecessorId: 'act-2050', successorId: 'act-2060', type: 'FS', lagDays: 0 },
    { id: 'dep-13', projectId: SEED_PROJECT_ID, predecessorId: 'act-2060', successorId: 'act-2070', type: 'FS', lagDays: 0 },
    // Concrete curing positive lag (+4 days)
    { id: 'dep-14', projectId: SEED_PROJECT_ID, predecessorId: 'act-2070', successorId: 'act-3010', type: 'FS', lagDays: 4 },
    { id: 'dep-15', projectId: SEED_PROJECT_ID, predecessorId: 'act-3010', successorId: 'act-3020', type: 'FS', lagDays: 0 },
    { id: 'dep-16', projectId: SEED_PROJECT_ID, predecessorId: 'act-3020', successorId: 'act-3030', type: 'FS', lagDays: 2 },
    { id: 'dep-17', projectId: SEED_PROJECT_ID, predecessorId: 'act-3030', successorId: 'act-3040', type: 'FS', lagDays: 2 },
    { id: 'dep-18', projectId: SEED_PROJECT_ID, predecessorId: 'act-3040', successorId: 'act-3050', type: 'FS', lagDays: 2 },
    { id: 'dep-19', projectId: SEED_PROJECT_ID, predecessorId: 'act-3050', successorId: 'act-3060', type: 'FS', lagDays: 2 },
    { id: 'dep-20', projectId: SEED_PROJECT_ID, predecessorId: 'act-3060', successorId: 'act-3070', type: 'FS', lagDays: 0 },
    // Envelope starts once 1st/2nd floor slab done
    { id: 'dep-21', projectId: SEED_PROJECT_ID, predecessorId: 'act-3040', successorId: 'act-4010', type: 'FS', lagDays: 0 },
    { id: 'dep-22', projectId: SEED_PROJECT_ID, predecessorId: 'act-4010', successorId: 'act-4020', type: 'FS', lagDays: -3 }, // Negative lead (fast-track)
    { id: 'dep-23', projectId: SEED_PROJECT_ID, predecessorId: 'act-3060', successorId: 'act-4020', type: 'FF', lagDays: 5 },
    { id: 'dep-24', projectId: SEED_PROJECT_ID, predecessorId: 'act-3050', successorId: 'act-4030', type: 'SS', lagDays: 5 },
    { id: 'dep-25', projectId: SEED_PROJECT_ID, predecessorId: 'act-3070', successorId: 'act-4040', type: 'FS', lagDays: 2 },
    // MEP Rough-in
    { id: 'dep-26', projectId: SEED_PROJECT_ID, predecessorId: 'act-4010', successorId: 'act-5010', type: 'SS', lagDays: 5 },
    { id: 'dep-27', projectId: SEED_PROJECT_ID, predecessorId: 'act-4010', successorId: 'act-5020', type: 'SS', lagDays: 7 },
    { id: 'dep-28', projectId: SEED_PROJECT_ID, predecessorId: 'act-4010', successorId: 'act-5030', type: 'SS', lagDays: 6 },
    { id: 'dep-29', projectId: SEED_PROJECT_ID, predecessorId: 'act-3070', successorId: 'act-5040', type: 'FS', lagDays: 0 },
    // Finishes
    { id: 'dep-30', projectId: SEED_PROJECT_ID, predecessorId: 'act-5010', successorId: 'act-6010', type: 'FS', lagDays: -4 }, // Negative lead
    { id: 'dep-31', projectId: SEED_PROJECT_ID, predecessorId: 'act-5030', successorId: 'act-6010', type: 'FF', lagDays: 3 },
    { id: 'dep-32', projectId: SEED_PROJECT_ID, predecessorId: 'act-6010', successorId: 'act-6020', type: 'FS', lagDays: 0 },
    { id: 'dep-33', projectId: SEED_PROJECT_ID, predecessorId: 'act-5020', successorId: 'act-6030', type: 'FS', lagDays: 0 },
    { id: 'dep-34', projectId: SEED_PROJECT_ID, predecessorId: 'act-6010', successorId: 'act-6030', type: 'SS', lagDays: 6 },
    { id: 'dep-35', projectId: SEED_PROJECT_ID, predecessorId: 'act-6020', successorId: 'act-6040', type: 'FS', lagDays: -2 },
    { id: 'dep-36', projectId: SEED_PROJECT_ID, predecessorId: 'act-6030', successorId: 'act-6040', type: 'FF', lagDays: 3 },
    { id: 'dep-37', projectId: SEED_PROJECT_ID, predecessorId: 'act-6030', successorId: 'act-6050', type: 'FS', lagDays: 0 },
    // Handover including SF relationship (e.g., T&C finishes after snagging begins)
    { id: 'dep-38', projectId: SEED_PROJECT_ID, predecessorId: 'act-4030', successorId: 'act-7010', type: 'FS', lagDays: 0 },
    { id: 'dep-39', projectId: SEED_PROJECT_ID, predecessorId: 'act-4040', successorId: 'act-7010', type: 'FS', lagDays: 0 },
    { id: 'dep-40', projectId: SEED_PROJECT_ID, predecessorId: 'act-5040', successorId: 'act-7010', type: 'FS', lagDays: 0 },
    { id: 'dep-41', projectId: SEED_PROJECT_ID, predecessorId: 'act-6040', successorId: 'act-7010', type: 'FS', lagDays: 0 },
    { id: 'dep-42', projectId: SEED_PROJECT_ID, predecessorId: 'act-6050', successorId: 'act-7010', type: 'FS', lagDays: 0 },
    { id: 'dep-43', projectId: SEED_PROJECT_ID, predecessorId: 'act-7010', successorId: 'act-7020', type: 'SF', lagDays: 12 },
    { id: 'dep-44', projectId: SEED_PROJECT_ID, predecessorId: 'act-7020', successorId: 'act-7030', type: 'FS', lagDays: 0 },
    { id: 'dep-45', projectId: SEED_PROJECT_ID, predecessorId: 'act-7010', successorId: 'act-7030', type: 'FS', lagDays: 0 },
    // LOE Hammock Links: spans from NTP (SS) to Project Handover (FF)
    { id: 'dep-46', projectId: SEED_PROJECT_ID, predecessorId: 'act-1000', successorId: 'act-1040', type: 'SS', lagDays: 0 },
    { id: 'dep-47', projectId: SEED_PROJECT_ID, predecessorId: 'act-1040', successorId: 'act-7030', type: 'FF', lagDays: 0 },
  ];

  const resources: Resource[] = [
    { id: 'res-lab-eng', projectId: SEED_PROJECT_ID, code: 'L-ENG', name: 'Site Civil Engineer', nameAr: 'مهندس موقع مدني', type: 'labor', rateUnit: 'day', unitLabel: 'day', standardRate: 180, currency: 'USD', maxUnitsPerDay: 4 },
    { id: 'res-lab-crew', projectId: SEED_PROJECT_ID, code: 'L-CRW', name: 'Skilled Construction Crew', nameAr: 'طاقم عمالة فنية', type: 'labor', rateUnit: 'day', unitLabel: 'day', standardRate: 45, currency: 'USD', maxUnitsPerDay: 40 },
    { id: 'res-lab-mep', projectId: SEED_PROJECT_ID, code: 'L-MEP', name: 'MEP Technician', nameAr: 'فني أعمال كهروميكانيكية', type: 'labor', rateUnit: 'day', unitLabel: 'day', standardRate: 65, currency: 'USD', maxUnitsPerDay: 16 },
    { id: 'res-eq-exc', projectId: SEED_PROJECT_ID, code: 'E-EXC', name: 'Hydraulic Excavator', nameAr: 'حفار هيدروليكي', type: 'equipment', rateUnit: 'day', unitLabel: 'day', standardRate: 420, currency: 'USD', maxUnitsPerDay: 2 },
    { id: 'res-eq-crn', projectId: SEED_PROJECT_ID, code: 'E-CRN', name: 'Tower Crane', nameAr: 'ونش برجي', type: 'equipment', rateUnit: 'day', unitLabel: 'day', standardRate: 650, currency: 'USD', maxUnitsPerDay: 1 },
    { id: 'res-eq-pmp', projectId: SEED_PROJECT_ID, code: 'E-PMP', name: 'Concrete Pump', nameAr: 'مضخة خرسانة', type: 'equipment', rateUnit: 'day', unitLabel: 'day', standardRate: 520, currency: 'USD', maxUnitsPerDay: 1 },
    { id: 'res-mat-conc', projectId: SEED_PROJECT_ID, code: 'M-CON', name: 'Ready-Mix Concrete (C35)', nameAr: 'خرسانة جاهزة (C35)', type: 'material', rateUnit: 'unit', unitLabel: 'm³', standardRate: 92, currency: 'USD', maxUnitsPerDay: 250 },
    { id: 'res-mat-rebar', projectId: SEED_PROJECT_ID, code: 'M-RBR', name: 'Deformed Steel Rebar', nameAr: 'حديد تسليح مشرشر', type: 'material', rateUnit: 'unit', unitLabel: 'ton', standardRate: 780, currency: 'USD', maxUnitsPerDay: 20 },
    { id: 'res-mat-blk', projectId: SEED_PROJECT_ID, code: 'M-BLK', name: 'Hollow Concrete Blocks', nameAr: 'طوب أسمنتي مفرغ', type: 'material', rateUnit: 'unit', unitLabel: 'm³', standardRate: 1950, currency: 'EGP', maxUnitsPerDay: 30 },
    { id: 'res-mat-tile', projectId: SEED_PROJECT_ID, code: 'M-TIL', name: 'Porcelain & Marble Flooring', nameAr: 'أرضيات بورسلين ورخام', type: 'material', rateUnit: 'unit', unitLabel: 'm²', standardRate: 28, currency: 'USD', maxUnitsPerDay: 200 },
    { id: 'res-fix-sub', projectId: SEED_PROJECT_ID, code: 'S-SUB', name: 'Specialist Subcontractor Package', nameAr: 'مقاول باطن متخصص (مقطوعية)', type: 'fixed', rateUnit: 'lump_sum', unitLabel: 'lot', standardRate: 1, currency: 'USD' },
  ];

  const assignments: ResourceAssignment[] = [
    // Earthwork
    { id: 'asg-01', projectId: SEED_PROJECT_ID, activityId: 'act-2010', resourceId: 'res-eq-exc', plannedUnits: 15, actualUnits: 16, remainingUnits: 0 },
    { id: 'asg-02', projectId: SEED_PROJECT_ID, activityId: 'act-2010', resourceId: 'res-lab-crew', plannedUnits: 60, actualUnits: 64, remainingUnits: 0 },
    { id: 'asg-03', projectId: SEED_PROJECT_ID, activityId: 'act-2030', resourceId: 'res-mat-conc', plannedUnits: 180, actualUnits: 185, remainingUnits: 0 },
    // Raft
    { id: 'asg-04', projectId: SEED_PROJECT_ID, activityId: 'act-2050', resourceId: 'res-mat-rebar', plannedUnits: 95, actualUnits: 102, remainingUnits: 0 },
    { id: 'asg-05', projectId: SEED_PROJECT_ID, activityId: 'act-2050', resourceId: 'res-lab-crew', plannedUnits: 120, actualUnits: 128, remainingUnits: 0 },
    { id: 'asg-06', projectId: SEED_PROJECT_ID, activityId: 'act-2060', resourceId: 'res-mat-conc', plannedUnits: 680, actualUnits: 695, remainingUnits: 0 },
    { id: 'asg-07', projectId: SEED_PROJECT_ID, activityId: 'act-2060', resourceId: 'res-eq-pmp', plannedUnits: 3, actualUnits: 3, remainingUnits: 0 },
    // Basement Columns & Ground Floor Slab (in progress!)
    { id: 'asg-08', projectId: SEED_PROJECT_ID, activityId: 'act-3010', resourceId: 'res-mat-conc', plannedUnits: 210, actualUnits: 214, remainingUnits: 0 },
    { id: 'asg-09', projectId: SEED_PROJECT_ID, activityId: 'act-3010', resourceId: 'res-mat-rebar', plannedUnits: 38, actualUnits: 41, remainingUnits: 0 },
    { id: 'asg-10', projectId: SEED_PROJECT_ID, activityId: 'act-3010', resourceId: 'res-eq-crn', plannedUnits: 12, actualUnits: 12, remainingUnits: 0 },
    { id: 'asg-11', projectId: SEED_PROJECT_ID, activityId: 'act-3020', resourceId: 'res-mat-conc', plannedUnits: 320, actualUnits: 230, remainingUnits: 90 },
    { id: 'asg-12', projectId: SEED_PROJECT_ID, activityId: 'act-3020', resourceId: 'res-mat-rebar', plannedUnits: 44, actualUnits: 34, remainingUnits: 12 },
    { id: 'asg-13', projectId: SEED_PROJECT_ID, activityId: 'act-3020', resourceId: 'res-eq-crn', plannedUnits: 10, actualUnits: 8, remainingUnits: 2 },
    // Remaining Superstructure
    { id: 'asg-14', projectId: SEED_PROJECT_ID, activityId: 'act-3030', resourceId: 'res-mat-conc', plannedUnits: 340, actualUnits: 0, remainingUnits: 340 },
    { id: 'asg-15', projectId: SEED_PROJECT_ID, activityId: 'act-3030', resourceId: 'res-mat-rebar', plannedUnits: 48, actualUnits: 0, remainingUnits: 48 },
    { id: 'asg-16', projectId: SEED_PROJECT_ID, activityId: 'act-3040', resourceId: 'res-mat-conc', plannedUnits: 340, actualUnits: 0, remainingUnits: 340 },
    { id: 'asg-17', projectId: SEED_PROJECT_ID, activityId: 'act-3040', resourceId: 'res-mat-rebar', plannedUnits: 48, actualUnits: 0, remainingUnits: 48 },
    { id: 'asg-18', projectId: SEED_PROJECT_ID, activityId: 'act-3050', resourceId: 'res-mat-conc', plannedUnits: 640, actualUnits: 0, remainingUnits: 640 },
    { id: 'asg-19', projectId: SEED_PROJECT_ID, activityId: 'act-3050', resourceId: 'res-mat-rebar', plannedUnits: 88, actualUnits: 0, remainingUnits: 88 },
    { id: 'asg-20', projectId: SEED_PROJECT_ID, activityId: 'act-3060', resourceId: 'res-mat-conc', plannedUnits: 260, actualUnits: 0, remainingUnits: 260 },
    { id: 'asg-21', projectId: SEED_PROJECT_ID, activityId: 'act-3060', resourceId: 'res-lab-eng', plannedUnits: 10, actualUnits: 0, remainingUnits: 10 },
    // Masonry (EGP material example!)
    { id: 'asg-22', projectId: SEED_PROJECT_ID, activityId: 'act-4010', resourceId: 'res-mat-blk', plannedUnits: 420, actualUnits: 0, remainingUnits: 420 },
    { id: 'asg-23', projectId: SEED_PROJECT_ID, activityId: 'act-4020', resourceId: 'res-mat-blk', plannedUnits: 360, actualUnits: 0, remainingUnits: 360 },
    // MEP
    { id: 'asg-24', projectId: SEED_PROJECT_ID, activityId: 'act-5010', resourceId: 'res-lab-mep', plannedUnits: 180, actualUnits: 0, remainingUnits: 180 },
    { id: 'asg-25', projectId: SEED_PROJECT_ID, activityId: 'act-5020', resourceId: 'res-lab-mep', plannedUnits: 240, actualUnits: 0, remainingUnits: 240 },
    { id: 'asg-26', projectId: SEED_PROJECT_ID, activityId: 'act-5030', resourceId: 'res-lab-mep', plannedUnits: 160, actualUnits: 0, remainingUnits: 160 },
    // Finishing
    { id: 'asg-27', projectId: SEED_PROJECT_ID, activityId: 'act-6010', resourceId: 'res-lab-crew', plannedUnits: 220, actualUnits: 0, remainingUnits: 220 },
    { id: 'asg-28', projectId: SEED_PROJECT_ID, activityId: 'act-6020', resourceId: 'res-mat-tile', plannedUnits: 2800, actualUnits: 0, remainingUnits: 2800 },
    { id: 'asg-29', projectId: SEED_PROJECT_ID, activityId: 'act-6030', resourceId: 'res-lab-crew', plannedUnits: 140, actualUnits: 0, remainingUnits: 140 },
    { id: 'asg-30', projectId: SEED_PROJECT_ID, activityId: 'act-6040', resourceId: 'res-lab-crew', plannedUnits: 150, actualUnits: 0, remainingUnits: 150 },
    { id: 'asg-31', projectId: SEED_PROJECT_ID, activityId: 'act-6050', resourceId: 'res-lab-mep', plannedUnits: 90, actualUnits: 0, remainingUnits: 90 },
    // LOE Resource Loading (Site Supervision Engineer)
    { id: 'asg-32', projectId: SEED_PROJECT_ID, activityId: 'act-1040', resourceId: 'res-lab-eng', plannedUnits: 120, actualUnits: 48, remainingUnits: 72 },
  ];

  const baselines: Baseline[] = [
    {
      id: BL_ORIGINAL_ID,
      projectId: SEED_PROJECT_ID,
      name: 'Original Baseline (BL0)',
      nameAr: 'خط الأساس الأصلي (BL0)',
      description: 'Approved contract schedule and budget baseline at Notice to Proceed.',
      dataDate: '2026-01-04',
      createdAt: '2026-01-04T08:00:00.000Z',
      isActive: true,
    },
  ];

  // Compute clean initial Original Baseline snapshot (with slight realistic slip on A3020)
  const baselineActsInput = activities.map((a) =>
    a.id === 'act-3020' ? { ...a, durationDays: 8 } : a,
  );
  const blSched = computeSchedule({
    project,
    calendars,
    wbsNodes,
    activities: baselineActsInput,
    dependencies,
    resources,
    assignments,
    exchangeRates,
  });

  const baselineActivities: BaselineActivitySnapshot[] = blSched.ok
    ? activities.map((a) => {
        const s = blSched.activities[a.id]!;
        return {
          id: `bla-${BL_ORIGINAL_ID}-${a.id}`,
          baselineId: BL_ORIGINAL_ID,
          activityId: a.id,
          startDate: s.earlyStart,
          finishDate: s.earlyFinish,
          startEpochDay: s.esEpoch,
          endEpochDay: s.efEpoch,
          durationDays: a.durationDays === 0 ? 0 : (a.id === 'act-3020' ? 8 : a.durationDays),
          plannedCostBase: s.plannedCostBase,
        };
      })
    : [];

  const delayEvents: DelayEvent[] = [
    {
      id: 'ev-slab-rev-001',
      projectId: SEED_PROJECT_ID,
      title: 'Owner Structural Slab Revision',
      titleAr: 'تعديل تصميمي من المالك على سقف الدور الأرضي',
      description: 'Redesign of Ground Floor transfer beams requested by client.',
      category: 'excusable_compensable',
      startDate: '2026-04-21',
      durationDays: 8,
      calendarId: null,
      status: 'active',
      links: [
        { id: 'lnk-1', direction: 'predecessor', activityId: 'act-3020', type: 'FS', lagDays: 0 },
        { id: 'lnk-2', direction: 'successor', activityId: 'act-3030', type: 'FS', lagDays: 0 },
      ],
      createdAt: now,
    },
    {
      id: 'ev-roof-acc-002',
      projectId: SEED_PROJECT_ID,
      title: 'Temporary Roof Access Restriction',
      titleAr: 'تقييد مؤقت للوصول إلى السطح',
      description: 'Absorbed inside Total Float of non-critical roof insulation work.',
      category: 'excusable_non_compensable',
      startDate: '2026-07-01',
      durationDays: 3,
      calendarId: null,
      status: 'draft',
      links: [
        { id: 'lnk-3', direction: 'successor', activityId: 'act-4040', type: 'FS', lagDays: 0 },
      ],
      createdAt: now,
    },
  ];

  // 4 pre-seeded P6 Activity Code Types for construction grouping & filtering
  const activityCodeTypes: ActivityCodeType[] = [
    { id: 'ct-bldg', projectId: SEED_PROJECT_ID, name: 'Building', nameAr: 'المبنى', color: '#2563eb', order: 1 },
    { id: 'ct-floor', projectId: SEED_PROJECT_ID, name: 'Floor', nameAr: 'الطابق', color: '#7c3aed', order: 2 },
    { id: 'ct-disc', projectId: SEED_PROJECT_ID, name: 'Discipline', nameAr: 'التخصص', color: '#0891b2', order: 3 },
    { id: 'ct-sub', projectId: SEED_PROJECT_ID, name: 'Subcontractor', nameAr: 'المقاول الباطن', color: '#d97706', order: 4 },
  ];

  const activityCodeValues: ActivityCodeValue[] = [
    // Building
    { id: 'cv-b1', projectId: SEED_PROJECT_ID, codeTypeId: 'ct-bldg', code: 'B1', name: 'Main Tower', nameAr: 'البرج الرئيسي', color: '#2563eb', order: 1 },
    { id: 'cv-b2', projectId: SEED_PROJECT_ID, codeTypeId: 'ct-bldg', code: 'B2', name: 'Annex / Podium', nameAr: 'الملحق / البوديوم', color: '#3b82f6', order: 2 },
    // Floor
    { id: 'cv-b0', projectId: SEED_PROJECT_ID, codeTypeId: 'ct-floor', code: 'B0', name: 'Substructure', nameAr: 'الأساسات والبدروم', color: '#64748b', order: 1 },
    { id: 'cv-gf', projectId: SEED_PROJECT_ID, codeTypeId: 'ct-floor', code: 'GF', name: 'Ground Floor', nameAr: 'الدور الأرضي', color: '#7c3aed', order: 2 },
    { id: 'cv-f1', projectId: SEED_PROJECT_ID, codeTypeId: 'ct-floor', code: 'F1', name: 'First / Typical', nameAr: 'الدور الأول / المتكرر', color: '#8b5cf6', order: 3 },
    { id: 'cv-rf', projectId: SEED_PROJECT_ID, codeTypeId: 'ct-floor', code: 'RF', name: 'Roof Level', nameAr: 'منسوب السطح', color: '#a855f7', order: 4 },
    // Discipline
    { id: 'cv-civ', projectId: SEED_PROJECT_ID, codeTypeId: 'ct-disc', code: 'CIV', name: 'Civil / Structural', nameAr: 'مدني / إنشائي', color: '#dc2626', order: 1 },
    { id: 'cv-arc', projectId: SEED_PROJECT_ID, codeTypeId: 'ct-disc', code: 'ARC', name: 'Architectural', nameAr: 'معماري / تشطيبات', color: '#059669', order: 2 },
    { id: 'cv-mep', projectId: SEED_PROJECT_ID, codeTypeId: 'ct-disc', code: 'MEP', name: 'Mechanical / Electrical', nameAr: 'كهروميكانيكي (MEP)', color: '#0284c7', order: 3 },
    { id: 'cv-gen', projectId: SEED_PROJECT_ID, codeTypeId: 'ct-disc', code: 'GEN', name: 'General / Approvals', nameAr: 'عام / اعتمادات', color: '#6b7280', order: 4 },
    // Subcontractor
    { id: 'cv-gc', projectId: SEED_PROJECT_ID, codeTypeId: 'ct-sub', code: 'GC', name: 'Main Contractor', nameAr: 'المقاول الرئيسي', color: '#1d4ed8', order: 1 },
    { id: 'cv-sc-str', projectId: SEED_PROJECT_ID, codeTypeId: 'ct-sub', code: 'SC-STR', name: 'Structure Sub', nameAr: 'مقاول الهيكل الخرساني', color: '#b91c1c', order: 2 },
    { id: 'cv-sc-mep', projectId: SEED_PROJECT_ID, codeTypeId: 'ct-sub', code: 'SC-MEP', name: 'MEP Sub', nameAr: 'مقاول الكهروميكانيك', color: '#0369a1', order: 3 },
    { id: 'cv-sc-fin', projectId: SEED_PROJECT_ID, codeTypeId: 'ct-sub', code: 'SC-FIN', name: 'Finishing Sub', nameAr: 'مقاول التشطيبات', color: '#047857', order: 4 },
  ];

  // Assign realistic code values across all 30+ sample activities
  const codeMapByActCode: Record<string, Record<string, string>> = {
    A1000: { 'ct-bldg': 'cv-b1', 'ct-floor': 'cv-b0', 'ct-disc': 'cv-gen', 'ct-sub': 'cv-gc' },
    A1010: { 'ct-bldg': 'cv-b1', 'ct-floor': 'cv-b0', 'ct-disc': 'cv-gen', 'ct-sub': 'cv-gc' },
    A1020: { 'ct-bldg': 'cv-b2', 'ct-floor': 'cv-gf', 'ct-disc': 'cv-gen', 'ct-sub': 'cv-gc' },
    A1030: { 'ct-bldg': 'cv-b1', 'ct-floor': 'cv-b0', 'ct-disc': 'cv-civ', 'ct-sub': 'cv-gc' },
    A1040: { 'ct-bldg': 'cv-b1', 'ct-floor': 'cv-gf', 'ct-disc': 'cv-gen', 'ct-sub': 'cv-gc' },
    A2010: { 'ct-bldg': 'cv-b1', 'ct-floor': 'cv-b0', 'ct-disc': 'cv-civ', 'ct-sub': 'cv-sc-str' },
    A2020: { 'ct-bldg': 'cv-b1', 'ct-floor': 'cv-b0', 'ct-disc': 'cv-civ', 'ct-sub': 'cv-sc-str' },
    A2030: { 'ct-bldg': 'cv-b1', 'ct-floor': 'cv-b0', 'ct-disc': 'cv-civ', 'ct-sub': 'cv-sc-str' },
    A2040: { 'ct-bldg': 'cv-b1', 'ct-floor': 'cv-b0', 'ct-disc': 'cv-civ', 'ct-sub': 'cv-sc-str' },
    A2050: { 'ct-bldg': 'cv-b1', 'ct-floor': 'cv-b0', 'ct-disc': 'cv-civ', 'ct-sub': 'cv-sc-str' },
    A2060: { 'ct-bldg': 'cv-b1', 'ct-floor': 'cv-b0', 'ct-disc': 'cv-civ', 'ct-sub': 'cv-sc-str' },
    A2070: { 'ct-bldg': 'cv-b1', 'ct-floor': 'cv-b0', 'ct-disc': 'cv-civ', 'ct-sub': 'cv-sc-str' },
    A3010: { 'ct-bldg': 'cv-b1', 'ct-floor': 'cv-b0', 'ct-disc': 'cv-civ', 'ct-sub': 'cv-sc-str' },
    A3020: { 'ct-bldg': 'cv-b1', 'ct-floor': 'cv-gf', 'ct-disc': 'cv-civ', 'ct-sub': 'cv-sc-str' },
    A3030: { 'ct-bldg': 'cv-b1', 'ct-floor': 'cv-f1', 'ct-disc': 'cv-civ', 'ct-sub': 'cv-sc-str' },
    A3040: { 'ct-bldg': 'cv-b1', 'ct-floor': 'cv-f1', 'ct-disc': 'cv-civ', 'ct-sub': 'cv-sc-str' },
    A3050: { 'ct-bldg': 'cv-b1', 'ct-floor': 'cv-f1', 'ct-disc': 'cv-civ', 'ct-sub': 'cv-sc-str' },
    A3060: { 'ct-bldg': 'cv-b1', 'ct-floor': 'cv-rf', 'ct-disc': 'cv-civ', 'ct-sub': 'cv-sc-str' },
    A3070: { 'ct-bldg': 'cv-b1', 'ct-floor': 'cv-rf', 'ct-disc': 'cv-civ', 'ct-sub': 'cv-sc-str' },
    A4010: { 'ct-bldg': 'cv-b1', 'ct-floor': 'cv-gf', 'ct-disc': 'cv-arc', 'ct-sub': 'cv-sc-fin' },
    A4020: { 'ct-bldg': 'cv-b1', 'ct-floor': 'cv-f1', 'ct-disc': 'cv-arc', 'ct-sub': 'cv-sc-fin' },
    A4030: { 'ct-bldg': 'cv-b2', 'ct-floor': 'cv-f1', 'ct-disc': 'cv-arc', 'ct-sub': 'cv-sc-fin' },
    A4040: { 'ct-bldg': 'cv-b1', 'ct-floor': 'cv-rf', 'ct-disc': 'cv-arc', 'ct-sub': 'cv-sc-fin' },
    A5010: { 'ct-bldg': 'cv-b1', 'ct-floor': 'cv-gf', 'ct-disc': 'cv-mep', 'ct-sub': 'cv-sc-mep' },
    A5020: { 'ct-bldg': 'cv-b1', 'ct-floor': 'cv-f1', 'ct-disc': 'cv-mep', 'ct-sub': 'cv-sc-mep' },
    A5030: { 'ct-bldg': 'cv-b2', 'ct-floor': 'cv-gf', 'ct-disc': 'cv-mep', 'ct-sub': 'cv-sc-mep' },
    A5040: { 'ct-bldg': 'cv-b1', 'ct-floor': 'cv-rf', 'ct-disc': 'cv-mep', 'ct-sub': 'cv-sc-mep' },
    A6010: { 'ct-bldg': 'cv-b1', 'ct-floor': 'cv-gf', 'ct-disc': 'cv-arc', 'ct-sub': 'cv-sc-fin' },
    A6020: { 'ct-bldg': 'cv-b1', 'ct-floor': 'cv-f1', 'ct-disc': 'cv-arc', 'ct-sub': 'cv-sc-fin' },
    A6030: { 'ct-bldg': 'cv-b2', 'ct-floor': 'cv-f1', 'ct-disc': 'cv-arc', 'ct-sub': 'cv-sc-fin' },
    A6040: { 'ct-bldg': 'cv-b1', 'ct-floor': 'cv-f1', 'ct-disc': 'cv-arc', 'ct-sub': 'cv-sc-fin' },
    A6050: { 'ct-bldg': 'cv-b1', 'ct-floor': 'cv-f1', 'ct-disc': 'cv-mep', 'ct-sub': 'cv-sc-mep' },
    A7010: { 'ct-bldg': 'cv-b1', 'ct-floor': 'cv-rf', 'ct-disc': 'cv-mep', 'ct-sub': 'cv-sc-mep' },
    A7020: { 'ct-bldg': 'cv-b1', 'ct-floor': 'cv-gf', 'ct-disc': 'cv-gen', 'ct-sub': 'cv-gc' },
    A7030: { 'ct-bldg': 'cv-b1', 'ct-floor': 'cv-gf', 'ct-disc': 'cv-gen', 'ct-sub': 'cv-gc' },
  };
  for (const act of activities) {
    const mapped = codeMapByActCode[act.activityCode];
    if (mapped) act.codeValues = { ...mapped };
  }

  // Sample weighted Activity Steps on Ground Floor Slab (A3020) and 1st Floor Slab (A3030)
  const activitySteps: ActivityStep[] = [
    { id: 'step-3020-1', activityId: 'act-3020', order: 1, name: 'Formwork', weight: 30, percentComplete: 100, completed: true },
    { id: 'step-3020-2', activityId: 'act-3020', order: 2, name: 'Rebar', weight: 40, percentComplete: 95, completed: false },
    { id: 'step-3020-3', activityId: 'act-3020', order: 3, name: 'Pouring & Curing', weight: 30, percentComplete: 0, completed: false },
    { id: 'step-3030-1', activityId: 'act-3030', order: 1, name: 'Formwork', weight: 30, percentComplete: 0, completed: false },
    { id: 'step-3030-2', activityId: 'act-3030', order: 2, name: 'Rebar', weight: 40, percentComplete: 0, completed: false },
    { id: 'step-3030-3', activityId: 'act-3030', order: 3, name: 'Pouring & Curing', weight: 30, percentComplete: 0, completed: false },
  ];

  return {
    project,
    calendars,
    wbsNodes,
    activities,
    dependencies,
    resources,
    assignments,
    exchangeRates,
    baselines,
    baselineActivities,
    baselineAssignments: [],
    delayEvents,
    activityCodeTypes,
    activityCodeValues,
    activitySteps,
  };
}
