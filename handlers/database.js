const mongoose = require('mongoose')
const { MongoDBURI } = require('./../config.json')

module.exports = async () => {
    mongoose.connection.on('disconnected', () =>
        console.warn('⚠️ MongoDB disconnected — retrying…')
    )
    mongoose.connection.on('reconnected', () =>
        console.log(global.styles.infoColor('✅ MongoDB reconnected'))
    )
    try {
        // useNewUrlParser / useUnifiedTopology were removed from the driver (no-ops + warnings).
        await mongoose.connect(MongoDBURI, { serverSelectionTimeoutMS: 15_000 })
        console.log(global.styles.infoColor('✅ Connected to MongoDB'))
    } catch (error) {
        // Without a DB every command would hang for 10s and then fail — stop clearly instead.
        console.error(
            '❌ Failed to connect to MongoDB — check MongoDBURI in config.json:',
            error.message
        )
        process.exit(1)
    }
}
