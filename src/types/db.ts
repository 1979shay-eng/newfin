// טיפוסי מסד הנתונים — תואמים ל-supabase/schema.sql

export type SourceType = 'osint' | 'humint' | 'finint'
export type Reliability = 'verified' | 'reported' | 'estimate'
export type Direction = 'bull' | 'bear' | 'neutral'
export type ItemStatus = 'draft' | 'published'

export interface Source {
  id: string
  name: string
  type: SourceType
  subtype: string | null
  reliability_default: Reliability
  base_url: string | null
  is_active: boolean
}

export interface Company {
  id: string
  maya_company_id: string | null
  name_he: string
  name_en: string | null
  sector: string | null
  is_active: boolean
}

export interface Item {
  id: string
  source_id: string
  company_id: string | null
  security_id: string | null
  title: string
  body: string
  bottom_line: string | null
  original_url: string | null
  published_at: string
  source_type: SourceType
  reliability: Reliability
  materiality_score: number // 1-10
  direction: Direction
  status: ItemStatus
  is_public: boolean
  lang: string
  cluster_id: string | null
  created_at: string
}

// פריט מועשר לתצוגה (עם שמות מצורפים ותגיות)
export interface AlsoReported {
  id: string
  source_name: string
  title: string
  url: string | null
}

export interface FeedItem extends Item {
  source_name: string
  company_name?: string | null
  company_sector?: string | null
  headline_tag?: string | null // תגית סקטור/מאקרו לכתבות בלי חברה
  headline_type?: 'sector' | 'macro' | null
  also_reported?: AlsoReported[] // אותו סיפור במקורות נוספים (cluster_id משותף)
  tags?: string[]
}

// התבטאות של בעל עניין (collector/statements.mjs). תמיד יש שם ו/או תפקיד.
export interface Statement {
  id: string
  company_id: string
  company_name: string
  speaker_name: string | null
  speaker_role: string | null
  quote: string
  is_verbatim: boolean // true = במירכאות במקור; false = העיתון מסר את דבריו
  topic: string | null
  context: string | null
  published_at: string
  source_name: string
  source_url: string | null
  source_title: string
}
