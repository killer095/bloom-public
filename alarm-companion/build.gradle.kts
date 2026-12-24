plugins {
    id("com.android.application") version "8.7.2"
}

val alarmHost = providers.gradleProperty("bloomAlarmHost").orElse("bloom.example").get()
require(alarmHost.matches(Regex("[a-z0-9][a-z0-9.-]*[a-z0-9]")) && "." in alarmHost) {
    "Set -PbloomAlarmHost to the Bloom site hostname."
}

android {
    namespace = "com.bloom.alarms"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.bloom.alarms"
        minSdk = 26
        targetSdk = 35
        versionCode = 11
        versionName = "0.10"
        buildConfigField("String", "BLOOM_ALARM_HOST", "\"$alarmHost\"")
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    buildFeatures {
        buildConfig = true
    }
}
