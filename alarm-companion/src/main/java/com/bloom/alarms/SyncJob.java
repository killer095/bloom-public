package com.bloom.alarms;

import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;

public final class SyncJob extends JobService {
    private static final int JOB = 18;
    private JobParameters current;

    static void schedule(Context context) {
        JobScheduler scheduler = context.getSystemService(JobScheduler.class);
        if (scheduler.getPendingJob(JOB) == null) {
            scheduler.schedule(new JobInfo.Builder(JOB, new ComponentName(context, SyncJob.class))
                    .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                    .setPeriodic(60L * 60 * 1000)
                    .setPersisted(true)
                    .build());
        }
    }

    static void cancel(Context context) {
        context.getSystemService(JobScheduler.class).cancel(JOB);
    }

    @Override public boolean onStartJob(JobParameters params) {
        String link = AlarmStore.link(this);
        if (link.isEmpty()) return false;
        current = params;
        AlarmFeed.sync(this, link, false, ignored -> {
            if (current == params) {
                current = null;
                jobFinished(params, false);
            }
        });
        return true;
    }

    @Override public boolean onStopJob(JobParameters params) {
        if (current == params) current = null;
        return false;
    }
}
