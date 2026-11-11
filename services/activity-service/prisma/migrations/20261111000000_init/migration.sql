-- CreateEnum
CREATE TYPE "ActivityCategory" AS ENUM ('HEALTH', 'FITNESS', 'LEARNING', 'PRODUCTIVITY', 'MINDFULNESS', 'SLEEP', 'OTHER');

-- CreateEnum
CREATE TYPE "ActivityFrequency" AS ENUM ('DAILY', 'WEEKLY', 'CUSTOM');

-- CreateTable
CREATE TABLE "activities" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "category" "ActivityCategory" NOT NULL,
    "frequency" "ActivityFrequency" NOT NULL,
    "days_of_week" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "preferred_time" VARCHAR(5),
    "notes" VARCHAR(500),
    "archived_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "activities_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "activities_user_id_archived_at_idx" ON "activities"("user_id", "archived_at");
