-- Additive: lets owners switch a discount off without deleting it.
ALTER TYPE "DiscountStatus" ADD VALUE IF NOT EXISTS 'DISABLED';
