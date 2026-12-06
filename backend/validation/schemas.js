const { z } = require('zod');

const statusUpdateSchema = z.object({
  body: z.object({
    user_id: z.coerce.number().int().positive(),
    new_status: z.string().trim().min(1)
  }),
  query: z.object({}).passthrough(),
  params: z.object({}).passthrough()
});

// カードの ID（学生証の番号・社員証・交通系 IC の IDm など、リーダーが送る文字列）。
// 名前は card_id。別名 student_id も受け付ける。
const statusByStudentIdSchema = z.object({
  body: z.object({
    card_id: z.string().trim().min(1).max(20).optional(),
    student_id: z.string().trim().min(1).max(20).optional(),
    timestamp: z.coerce.number().int().positive().optional()
  }).refine((body) => Boolean(body.card_id || body.student_id), { message: 'card_id is required' }),
  query: z.object({}).passthrough(),
  params: z.object({}).passthrough()
});

const adminInvalidateStatusLogSchema = z.object({
  body: z.object({}).passthrough(),
  query: z.object({}).passthrough(),
  params: z.object({
    id: z.coerce.number().int().positive()
  })
});

const publicAchievementsQuerySchema = z.object({
  body: z.object({}).passthrough(),
  params: z.object({}).passthrough(),
  query: z.object({
    user_id: z.coerce.number().int().positive(),
    year: z.coerce.number().int().optional(),
    month: z.coerce.number().int().min(1).max(12).optional()
  }).superRefine((query, ctx) => {
    const hasYear = query.year !== undefined;
    const hasMonth = query.month !== undefined;
    if (hasYear !== hasMonth) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: [hasYear ? 'month' : 'year'],
        message: 'year and month must be provided together'
      });
    }
  })
});

const publicYearMonthQuerySchema = z.object({
  body: z.object({}).passthrough(),
  params: z.object({}).passthrough(),
  query: z.object({
    year: z.coerce.number().int(),
    month: z.coerce.number().int().min(1).max(12)
  })
});

const publicTimetableQuerySchema = z.object({
  body: z.object({}).passthrough(),
  params: z.object({}).passthrough(),
  query: z.object({
    date: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/)
  })
});

const adminStatusLogsQuerySchema = z.object({
  body: z.object({}).passthrough(),
  params: z.object({}).passthrough(),
  query: z.object({
    date: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/),
    user_id: z.coerce.number().int().positive()
  })
});

const adminCreateUserSchema = z.object({
  query: z.object({}).passthrough(),
  params: z.object({}).passthrough(),
  body: z.object({
    name: z.string().trim().min(1),
    student_id: z.string().trim().min(1).max(20).nullable().optional()
  })
});

const adminUpdateUserSchema = z.object({
  query: z.object({}).passthrough(),
  params: z.object({
    id: z.coerce.number().int().positive()
  }),
  body: z.object({
    name: z.string().trim().min(1).optional(),
    student_id: z.string().trim().min(1).max(20).nullable().optional()
  }).superRefine((body, ctx) => {
    if (body.name === undefined && body.student_id === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['name'],
        message: 'name or student_id must be provided'
      });
    }
  })
});

const adminLinkingModeStartSchema = z.object({
  body: z.object({}).passthrough(),
  query: z.object({}).passthrough(),
  params: z.object({
    id: z.coerce.number().int().positive()
  })
});

const adminDeactivateUserSchema = z.object({
  body: z.object({}).passthrough(),
  query: z.object({}).passthrough(),
  params: z.object({
    id: z.coerce.number().int().positive()
  })
});

const adminUserActivityReportSchema = z.object({
  body: z.object({}).passthrough(),
  query: z.object({}).passthrough(),
  params: z.object({
    id: z.coerce.number().int().positive()
  })
});

const adminRevokeAchievementSchema = z.object({
  query: z.object({}).passthrough(),
  params: z.object({}).passthrough(),
  body: z.object({
    user_id: z.coerce.number().int().positive(),
    achievement_code: z.string().trim().min(1),
    target_year: z.coerce.number().int().optional(),
    target_month: z.coerce.number().int().min(1).max(12).optional()
  }).superRefine((body, ctx) => {
    const hasYear = body.target_year !== undefined;
    const hasMonth = body.target_month !== undefined;
    if (hasYear !== hasMonth) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: [hasYear ? 'target_month' : 'target_year'],
        message: 'target_year and target_month must be provided together'
      });
    }
  })
});

const adminSiteAnnouncementUpdateSchema = z.object({
  query: z.object({}).passthrough(),
  params: z.object({}).passthrough(),
  body: z.object({
    announcements: z.array(z.object({
      message: z.string().trim().min(1).max(300),
      deadline_date: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable()
    })).min(1).max(3)
  })
});

const adminSiteAnnouncementSlotUpdateSchema = z.object({
  query: z.object({}).passthrough(),
  params: z.object({ index: z.coerce.number().int().min(1).max(3) }),
  body: z.object({
    message: z.string().trim().min(1).max(300),
    deadline_date: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable()
  })
});

const adminSiteAnnouncementSlotIndexSchema = z.object({
  query: z.object({}).passthrough(),
  params: z.object({ index: z.coerce.number().int().min(1).max(3) }),
  body: z.object({}).passthrough()
});

module.exports = {
  statusUpdateSchema,
  statusByStudentIdSchema,
  adminInvalidateStatusLogSchema,
  adminStatusLogsQuerySchema,
  adminCreateUserSchema,
  adminUpdateUserSchema,
  adminLinkingModeStartSchema,
  adminDeactivateUserSchema,
  adminUserActivityReportSchema,
  adminRevokeAchievementSchema,
  adminSiteAnnouncementUpdateSchema,
  adminSiteAnnouncementSlotUpdateSchema,
  adminSiteAnnouncementSlotIndexSchema,
  publicAchievementsQuerySchema,
  publicYearMonthQuerySchema,
  publicTimetableQuerySchema
};