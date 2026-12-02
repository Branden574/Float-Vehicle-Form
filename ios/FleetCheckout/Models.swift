import Foundation

struct FleetUser: Codable, Identifiable {
  var id: String
  var email: String
  var name: String
  var department: String
  var charter: String
  var manager: String
  var role: String
  var staffApproved: Bool?
  var canAccessFleet: Bool?
  var authorizedDriver: Bool
  var active: Bool
}
struct Vehicle: Codable, Identifiable {
  var id: String
  var name: String
  var make: String
  var model: String
  var year: Int
  var plate: String
  var vinLast4: String
  var site: String
  var mileageVersion: Int? = nil
  var currentMileage: Int
  var status: String
  var photoUrl: String
  var notes: String
  var archived: Bool
}
struct FleetSettings: Codable {
  var appName: String
  var organizationName: String
  var site: String
  var timezone: String
  var notificationRecipients: [String]?
  var reservationManagerEmails: [String]?
  var returnReviewerEmails: [String]?
  var employeeCopy: Bool
  var reviewMode: String
  var allowPhotoImports: Bool
  var sessionMinutes: Int
  var requiredPhotoViews: [String]?
}
struct FleetSession: Codable {
  var rememberedUntil: String?
  var user: FleetUser
  var csrfToken: String
  var settings: FleetSettings
}
struct DamagePosition: Codable, Equatable {
  var x: Double
  var y: Double
  var diagram = "vehicle-v1"
}
struct Damage: Codable, Equatable {
  var area: String
  var type: String
  var notes = ""
  var position: DamagePosition?
}
extension Damage {
  /// Uses the same region boundaries and edge padding as the web diagram.
  static func placed(x: Double, y: Double, type: String) -> Damage {
    let area =
      y < 0.17
      ? "front"
      : y > 0.84
        ? "rear" : x < 0.3 ? "driver" : x > 0.7 ? "passenger" : y < 0.42 ? "windshield" : "roof"
    return Damage(
      area: area, type: type,
      position: DamagePosition(x: min(0.98, max(0.02, x)), y: min(0.98, max(0.02, y))))
  }
}
struct Inspection: Codable {
  var fuelFull: Bool
  var interiorClean: Bool
  var gasCard: Bool
  var emergencyKitsPresent: Bool?
  var missingEmergencyKits: String?
  var receiptReceived: Bool?
  var keyReturned: Bool?
  var windshield: String
  var damage: [Damage]
  var damageScope: String?
  var notes: String
}
struct OdometerReplacement: Codable {
  var id: String
  var oldReading: Int
  var newReading: Int
  var reason: String
}
/// Signed snapshots can predate saved charter profiles. Never replace their
/// historical values with the employee's current account information.
struct EmployeeSnapshot: Codable {
  var name: String
  var department: String
  var charter: String?
  var displayedCharter: String {
    guard let charter, !charter.isEmpty else { return department }
    return charter
  }
}
struct Trip: Codable, Identifiable {
  var id: String
  var vehicleId: String
  var employeeId: String
  var status: String
  var checkoutAt: String
  var projectedReturnAt: String
  var returnedAt: String?
  var startingMileage: Int
  var endingMileage: Int?
  var tripMileage: Int?
  var employeeSnapshot: EmployeeSnapshot
  var vehicleSnapshot: Vehicle
  var checkoutInspection: Inspection
  var returnInspection: Inspection?
  var flags: [String]
  var overdue: Bool
  var odometerReplacement: OdometerReplacement?
  func distance(ending: Int) -> Int {
    if let replacement = odometerReplacement {
      return replacement.oldReading - startingMileage + ending - replacement.newReading
    }
    return ending - startingMileage
  }
}
struct FleetPhoto: Codable, Identifiable, Equatable {
  var id: String
  var view: String
  var stage: String
  var url: String
  var originalUrl: String
}
struct Review: Codable, Identifiable {
  var id: String
  var stage: String
  var initials: String
  var decision: String
  var reason: String
}
struct MileageRevision: Decodable, Identifiable {
  var id: String
  var field: String
  var originalValue: Int
  var correctedValue: Int
  var reason: String
  var createdAt: String
  var acknowledgedAt: String?
}
struct TripDetail: Decodable {
  var canReviewReturn: Bool?
  var reportFilenames: [String: String]?
  var trip: Trip
  var photos: [FleetPhoto]
  var reviews: [Review]
  var revisions: [MileageRevision]
}
struct VehicleList: Decodable { var vehicles: [Vehicle] }
struct VehicleInspection: Decodable, Identifiable {
  var id: String
  var name: String
  var plate: String
  var site: String
}
struct TripList: Decodable {
  var vehicleInspections: [VehicleInspection]?
  var trips: [Trip]
  var pendingReturns: [Trip]?
}
struct TripResult: Decodable { var trip: Trip }
struct PhotoResult: Decodable { var photo: FleetPhoto }
struct CodeChallenge: Decodable {
  var challengeId: String
  var expiresInSeconds: Int?
  var retryAfterSeconds: Int?
}
struct UploadTicket: Decodable {
  var direct: Bool
  var ticketId: String?
  var url: String?
  var headers: [String: String]?
}
struct SettingsResult: Decodable { var settings: FleetSettings }
struct ReportDelivery: Decodable, Identifiable {
  var id: String { email }
  var email: String
  var status: String
  var updatedAt: String
  var viaLink: Bool
}
struct FormNotice: Decodable, Identifiable {
  var id: String
  var tripId: String
  var stage: String
  var status: String
  var createdAt: String
  var recipients: [String]
  var deliveries: [ReportDelivery]?
  var error: String?
  var title: String {
    if stage == "return" { return "Completed check-in" }
    if stage == "return_review" { return "Return review request" }
    return "Checkout"
  }
}
struct FormEmailEntry: Identifiable {
  let notice: FormNotice
  let trip: Trip?
  let checkInID: String?
  let historicalCheckout: Bool
  var id: String { notice.id }
  var checkoutNeedsTrip: Bool { notice.stage == "checkout" && !historicalCheckout && trip == nil }

  static func history(_ notices: [FormNotice], trips: [Trip]) -> [Self] {
    let tripsByID = Dictionary(trips.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
    let checkIns = Dictionary(
      notices.filter { $0.stage == "return" }.map { ($0.tripId, $0.id) },
      uniquingKeysWith: { first, _ in first })
    let reviewedReturns = Set(notices.filter { $0.stage == "return_review" }.map(\.tripId))
    return notices.map { notice in
      let trip = tripsByID[notice.tripId]
      let checkInID = checkIns[notice.tripId]
      let returned = trip?.returnedAt != nil || trip?.status == "returned"
        || checkInID != nil || reviewedReturns.contains(notice.tripId)
      return Self(
        notice: notice, trip: trip, checkInID: checkInID,
        historicalCheckout: notice.stage == "checkout" && returned)
    }
  }
}
struct AdminOverview: Decodable {
  var inspectionReferralVehicleIds: [String]?
  var notifications: [FormNotice]?
  var users: [FleetUser]
  var vehicles: [Vehicle]
  var settings: FleetSettings
}
struct EmptyResponse: Decodable {}

func humanize(_ value: String) -> String {
  value.replacingOccurrences(of: "_", with: " ").capitalized
}
func displayDate(_ value: String) -> String {
  let parser = ISO8601DateFormatter()
  parser.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
  let date = parser.date(from: value) ?? ISO8601DateFormatter().date(from: value)
  return date?.formatted(date: .abbreviated, time: .shortened) ?? value
}
