/**
 * Reusable bilingual construction Activity Step Templates.
 * Pure TypeScript — zero React/Dexie/DOM imports.
 */

import type { StepTemplate } from '@/types/steps';

export const STEP_TEMPLATES: StepTemplate[] = [
  {
    id: 'rc-concrete',
    name: 'Reinforced Concrete',
    nameAr: 'خرسانة مسلحة',
    descriptionEn: 'Formwork (30%), Rebar (40%), Pouring & Curing (30%)',
    descriptionAr: 'الشدة الخشبية (30%)، حديد التسليح (40%)، الصب والمعالجة (30%)',
    items: [
      { name: 'Formwork', nameAr: 'الشدة الخشبية / المعدنية (النجارة)', weight: 30 },
      { name: 'Rebar', nameAr: 'حديد التسليح (الحدادة)', weight: 40 },
      { name: 'Pouring & Curing', nameAr: 'الصب والمعالجة بالمياه', weight: 30 },
    ],
  },
  {
    id: 'masonry',
    name: 'Masonry',
    nameAr: 'مباني',
    descriptionEn: 'Setting Out & First Course (15%), Blockwork (65%), Lintels & Finishing (20%)',
    descriptionAr: 'القد والتوقيع وأول مدماك (15%)، أعمال البلوك (65%)، الأعتاب والتقفيل (20%)',
    items: [
      { name: 'Setting Out & First Course', nameAr: 'التوقيع وأول مدماك', weight: 15 },
      { name: 'Blockwork', nameAr: 'بناء الحوائط والبلوك', weight: 65 },
      { name: 'Lintels & Finishing', nameAr: 'الأعتاب وتقفيل الفواصل', weight: 20 },
    ],
  },
  {
    id: 'mep-rough-in',
    name: 'MEP Rough-In',
    nameAr: 'تمديدات كهروميكانيكية',
    descriptionEn: 'Sleeves & Conduits (35%), Pulling/Piping (45%), Pressure/Megger Test (20%)',
    descriptionAr: 'الجلب والمواسير المدفونة (35%)، سحب الأسلاك والتمديدات (45%)، اختبار الضغط/الميجر (20%)',
    items: [
      { name: 'Sleeves & Conduits', nameAr: 'الجلب والخراطيم التأسيسية', weight: 35 },
      { name: 'Pulling / Piping', nameAr: 'سحب الأسلاك وتمديد المواسير', weight: 45 },
      { name: 'Pressure / Megger Test', nameAr: 'اختبار الضغط / الميجر', weight: 20 },
    ],
  },
  {
    id: 'plastering-painting',
    name: 'Plastering & Painting',
    nameAr: 'محارة ودهانات',
    descriptionEn: 'Surface Prep & Mesh (25%), Plastering / Putty (45%), Primer & Final Coats (30%)',
    descriptionAr: 'تجهيز السطح والشبك (25%)، المحارة / المعجون (45%)، الأساس والأوجه النهائية (30%)',
    items: [
      { name: 'Surface Prep & Mesh', nameAr: 'تجهيز السطح وتركيب الشبك', weight: 25 },
      { name: 'Plastering / Putty', nameAr: 'المحارة / المعجون', weight: 45 },
      { name: 'Primer & Final Coats', nameAr: 'البرايمر والأوجه النهائية', weight: 30 },
    ],
  },
  {
    id: 'steel-structure',
    name: 'Steel Structure',
    nameAr: 'هيكل معدني',
    descriptionEn: 'Anchor Bolts & Erection (40%), Alignment & Torquing (35%), Touch-Up Paint (25%)',
    descriptionAr: 'جوايط التثبيت والتركيب (40%)، الوزنية وربط المسامير (35%)، دهان اللمسات النهائية (25%)',
    items: [
      { name: 'Anchor Bolts & Erection', nameAr: 'جوايط التثبيت وتركيب العناصر', weight: 40 },
      { name: 'Alignment & Torquing', nameAr: 'الوزنية والشد بالعزم المحدد', weight: 35 },
      { name: 'Touch-Up Paint', nameAr: 'دهانات الإصلاح والتشطيب', weight: 25 },
    ],
  },
];
