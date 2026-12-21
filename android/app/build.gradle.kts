plugins {
    id("com.android.application") version "9.5.1"
}

android {
    namespace = "top.umamusumelivewiki.tracen"
    compileSdk = 37
    defaultConfig {
        applicationId = "top.umamusumelivewiki.tracen"
        minSdk = 29
        targetSdk = 36
        versionCode = 4
        versionName = "1.0.3"
    }
    buildFeatures { buildConfig = true }
    buildTypes {
        debug { applicationIdSuffix = ".debug" }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

dependencies {
    implementation("androidx.activity:activity:1.13.0")
    implementation("androidx.core:core:1.19.1")
}
