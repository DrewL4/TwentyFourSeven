-- AlterTable
ALTER TABLE "media_show" ADD COLUMN "originallyAvailableAt" DATETIME;
ALTER TABLE "media_show" ADD COLUMN "rating" REAL;
ALTER TABLE "media_show" ADD COLUMN "tagline" TEXT;

-- AlterTable
ALTER TABLE "media_episode" ADD COLUMN "airDate" DATETIME;
ALTER TABLE "media_episode" ADD COLUMN "directors" TEXT;
ALTER TABLE "media_episode" ADD COLUMN "rating" REAL;
ALTER TABLE "media_episode" ADD COLUMN "writers" TEXT;

-- AlterTable
ALTER TABLE "media_movie" ADD COLUMN "originallyAvailableAt" DATETIME;
ALTER TABLE "media_movie" ADD COLUMN "rating" REAL;
ALTER TABLE "media_movie" ADD COLUMN "tagline" TEXT;

-- AlterTable
ALTER TABLE "local_media_item" ADD COLUMN "metaSig" TEXT;
ALTER TABLE "local_media_item" ADD COLUMN "probeTags" TEXT;

-- CreateIndex
CREATE INDEX "media_episode_showId_seasonNumber_episodeNumber_idx" ON "media_episode"("showId", "seasonNumber", "episodeNumber");

