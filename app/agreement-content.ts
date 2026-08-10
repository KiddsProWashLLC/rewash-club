export const CARE_TERMS=[
 ["Cancellation & Refunds","You can cancel anytime, but monthly payments and the initial investment are non-refundable if cancelled less than 3 business days before your appointment."],
 ["Extra Charges","There will be no additional fees unless the work requires more than a one-hour touch-up."],
 ["Technician Assignment","Only one technician will handle your job at a time."],
 ["Cleaning Standards","Cleaning results may vary, and Kidd’s ProWash will work with you to meet your expectations."],
 ["Cleaning Solution","A 10% bleach and 90% water mix is used; heavily soiled areas may need multiple visits."],
 ["Post-Cleaning Cancellation","If you cancel after a cleaning but before payment, the charge for that month still applies."],
 ["Initial Payment","The first payment covers the first quarter’s cleaning; monthly billing starts the month after."],
 ["Monthly Billing","You’ll be charged monthly, 12 times per year, to receive at least four scheduled cleanings and optional monthly touch-ups."],
 ["Access & Notifications","You don’t need to be home, but must allow access. Kidd’s ProWash will send notices two weeks before and on the service day."],
 ["Service Photos","Photos of completed work are available through your CARE portal."],
 ["Initial Cleaning","The first cleaning may take longer or require extra pressure washing for immediate results."],
 ["Rescheduling","Appointments may be moved due to weather or emergencies, with a 14-day reschedule window."]
] as const;
export const CARE_SERVICES=[
 ["Roof Softwash","Includes solar panel cleaning"],
 ["Roof Preservation","Roof oil"],
 ["Gutter Brightening","Black vertical stripes that bleach and pressure cannot remove"],
 ["Inside Gutter Cleaning",""],
 ["House Washing","Includes exterior window cleaning and awnings; not a squeegee cleaning"],
 ["Re-apply Protective Coating","Paint protection against oxidation that keeps caulking and sealants intact"],
 ["Screened-in Porch / Decks",""],
 ["Exterior Floor Wash","Driveway, sidewalk, pool deck, front and back porch"],
 ["Guaranteed Weed Removal",""],
 ["Garbage Can Cleaning",""],
 ["Walls and/or Fence Cleaning",""],
 ["Outdoor Upholstery Cleaning","Includes umbrellas"]
] as const;
export const DEFAULT_SCHEDULE:Record<string,number[]>={"Roof Softwash":[4],"Roof Preservation":[4],"Gutter Brightening":[1,3],"Inside Gutter Cleaning":[1,3],"House Washing":[1,3],"Re-apply Protective Coating":[1,3],"Screened-in Porch / Decks":[2],"Exterior Floor Wash":[1,2,3,4],"Guaranteed Weed Removal":[1,2,3,4],"Garbage Can Cleaning":[1,2,3,4],"Walls and/or Fence Cleaning":[2],"Outdoor Upholstery Cleaning":[2]};
export const DEFAULT_BENEFITS=["Free debris removal from your roof and/or screen enclosure up to once a month, by request.","Free pollen removal from your property up to once per month, by request.","Monthly touch-ups as requested, limited to one hour; additional discounted charges may apply."];
